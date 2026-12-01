import { db, type Collection, type ScorePrefs, type ScoreRecord } from './db';
import { findImporter } from '../importers';
import { removeFromFolder, rewriteScoreFiles, scheduleFolderSync } from '../storage/folder';
import { musicXmlText } from '../storage/exportScore';
import { analyzeParts, splitPart, type SplitMode } from '../score/splitVoices';

export type AddOutcome =
  | { file: string; ok: true; record: ScoreRecord }
  | { file: string; ok: false; duplicate?: boolean; existingId?: string; error: string };

async function sha256(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export async function addFile(file: File, onProgress?: (text: string, fraction?: number) => void): Promise<AddOutcome> {
  const importer = findImporter(file);
  if (!importer) return { file: file.name, ok: false, error: 'Unsupported file type' };

  const hash = await sha256(await file.arrayBuffer());
  const existing = await db.scores.where('hash').equals(hash).first();
  if (existing) return { file: file.name, ok: false, duplicate: true, existingId: existing.id, error: `Already in library as "${existing.title}"` };

  try {
    const res = await importer.import(file, onProgress);
    const record: ScoreRecord = {
      id: newId(),
      title: res.title,
      composer: res.composer,
      tracks: res.tracks,
      source: file,
      sourceName: file.name,
      sourceType: file.type || importer.id,
      data: res.data,
      hash,
      status: res.status,
      warnings: res.warnings,
      addedAt: Date.now(),
    };
    // "Title (Alto).musicxml" (shared via My Voice) selects that track as My Voice.
    const hint = /\(([^()]+)\)\.(musicxml|xml|mxl)$/i.exec(file.name)?.[1]?.trim().toLowerCase();
    const voice = hint ? res.tracks.findIndex((t) => t.trim().toLowerCase() === hint) : -1;
    if (voice >= 0) record.prefs = { myVoice: voice, myVoiceOpts: { pianoFollows: true, saved: {} } };
    await db.scores.add(record);
    scheduleFolderSync();
    return { file: file.name, ok: true, record };
  } catch (e) {
    return { file: file.name, ok: false, error: (e as Error).message ?? String(e) };
  }
}

export async function addFiles(
  files: Iterable<File>,
  onProgress?: (text: string, fraction?: number) => void,
): Promise<AddOutcome[]> {
  const out: AddOutcome[] = [];
  for (const f of files) out.push(await addFile(f, onProgress)); // sequential: keeps memory low on phones
  return out;
}

export function listScores(): Promise<ScoreRecord[]> {
  return db.scores.orderBy('addedAt').reverse().toArray();
}

export function getScore(id: string): Promise<ScoreRecord | undefined> {
  return db.scores.get(id);
}

export async function deleteScore(id: string): Promise<void> {
  const rec = await db.scores.get(id);
  await db.transaction('rw', db.scores, db.collections, async () => {
    await db.scores.delete(id);
    await pruneCollections([id]);
  });
  if (rec) await removeFromFolder(rec).catch(() => {});
}

export async function deleteScores(ids: string[]): Promise<void> {
  for (const id of ids) await deleteScore(id);
}

// ---- collections (setlists / song books) ----

/** Removes song ids from every collection (used when songs are deleted). */
async function pruneCollections(songIds: string[]): Promise<void> {
  const gone = new Set(songIds);
  for (const c of await db.collections.toArray()) {
    if (c.songIds.some((i) => gone.has(i))) await db.collections.update(c.id, { songIds: c.songIds.filter((i) => !gone.has(i)), updatedAt: Date.now() });
  }
}

export function listCollections(): Promise<Collection[]> {
  return db.collections.toArray().then((l) => l.sort((a, b) => a.createdAt - b.createdAt));
}

export async function createCollection(name: string, songIds: string[] = []): Promise<Collection> {
  const n = name.trim();
  if (!n) throw new Error('The name cannot be empty');
  const now = Date.now();
  const c: Collection = { id: newId(), name: n.slice(0, 80), createdAt: now, updatedAt: now, songIds: [...new Set(songIds)] };
  await db.collections.add(c);
  scheduleFolderSync();
  return c;
}

export async function renameCollection(id: string, name: string): Promise<void> {
  const n = name.trim();
  if (!n) throw new Error('The name cannot be empty');
  await db.collections.update(id, { name: n.slice(0, 80), updatedAt: Date.now() });
  scheduleFolderSync();
}

/** Deletes the collection only; its songs stay in the library. */
export async function deleteCollection(id: string): Promise<void> {
  await db.collections.delete(id);
  scheduleFolderSync();
}

/** Appends songs (those not yet in it) at the end of the collection; returns how many were added. */
export async function addToCollection(id: string, songIds: string[]): Promise<number> {
  const c = await db.collections.get(id);
  if (!c) throw new Error('Collection not found');
  const have = new Set(c.songIds);
  const add = [...new Set(songIds)].filter((s) => !have.has(s));
  if (add.length) await db.collections.update(id, { songIds: [...c.songIds, ...add], updatedAt: Date.now() });
  scheduleFolderSync();
  return add.length;
}

export async function removeFromCollection(id: string, songIds: string[]): Promise<void> {
  const c = await db.collections.get(id);
  if (!c) return;
  const gone = new Set(songIds);
  await db.collections.update(id, { songIds: c.songIds.filter((s) => !gone.has(s)), updatedAt: Date.now() });
  scheduleFolderSync();
}

/** Sets which collections one song is in (checkbox sheet); new memberships go to the end. */
export async function setSongCollections(songId: string, collectionIds: string[]): Promise<void> {
  const want = new Set(collectionIds);
  for (const c of await db.collections.toArray()) {
    const has = c.songIds.includes(songId);
    if (want.has(c.id) && !has) await db.collections.update(c.id, { songIds: [...c.songIds, songId], updatedAt: Date.now() });
    else if (!want.has(c.id) && has) await db.collections.update(c.id, { songIds: c.songIds.filter((s) => s !== songId), updatedAt: Date.now() });
  }
  scheduleFolderSync();
}

/** Moves a song one place up (-1) or down (+1) inside a collection. */
export async function moveInCollection(id: string, songId: string, delta: -1 | 1): Promise<void> {
  const c = await db.collections.get(id);
  if (!c) return;
  const from = c.songIds.indexOf(songId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= c.songIds.length) return;
  const ids = [...c.songIds];
  [ids[from], ids[to]] = [ids[to], ids[from]];
  await db.collections.update(id, { songIds: ids, updatedAt: Date.now() });
  scheduleFolderSync();
}

/** Rename a score and/or set its subtitle (empty subtitle removes it). */
export async function updateScoreInfo(id: string, info: { title: string; subtitle?: string }): Promise<void> {
  const title = info.title.trim();
  if (!title) throw new Error('The title cannot be empty');
  const subtitle = info.subtitle?.trim() || undefined;
  await db.scores.update(id, { title, subtitle });
  scheduleFolderSync();
}

export async function savePrefs(id: string, prefs: ScorePrefs): Promise<void> {
  await db.scores.update(id, { prefs });
  scheduleFolderSync();
}

/** Save renamed tracks: names in prefs (source of truth) + the displayed track list (library card, search). */
export async function saveTrackNames(id: string, prefs: ScorePrefs, tracks: string[]): Promise<void> {
  await db.scores.update(id, { prefs, tracks });
  scheduleFolderSync();
}

export function touchScore(id: string): Promise<number> {
  return db.scores.update(id, { lastOpenedAt: Date.now() });
}

export function matches(s: ScoreRecord, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [s.title, s.subtitle ?? '', s.composer ?? '', s.sourceName, ...s.tracks].some((x) => x.toLowerCase().includes(q));
}

// ---- editing: split a track into voices / undo ----

function partNamesOf(xml: string): string[] {
  return analyzeParts(xml).map((p, i) => p.name?.replace(/ /g, ' ').trim() || `Track ${i + 1}`);
}

/** Track names to show (renames applied) for the library card / search. */
function displayTracks(xml: string, prefs: ScorePrefs | undefined): string[] {
  return partNamesOf(xml).map((n, i) => prefs?.trackNames?.[String(i)] || n);
}

/** Per-track settings after track `index` became `count` tracks (index … index+count-1). */
function remapPrefs(prefs: ScorePrefs | undefined, index: number, count: number): ScorePrefs {
  const p: ScorePrefs = { ...(prefs ?? {}) };
  const map = (j: number) => (j < index ? [j] : j > index ? [j + count - 1] : Array.from({ length: count }, (_, k) => index + k));
  const mapList = (l?: number[]) => (l ? [...new Set(l.flatMap(map))].sort((a, b) => a - b) : l);
  p.muted = mapList(p.muted);
  p.solo = mapList(p.solo);
  p.pianoTracks = mapList(p.pianoTracks);
  if (typeof p.trackView === 'number') p.trackView = map(p.trackView)[0];
  if (p.trackNames) {
    const names: Record<string, string> = {};
    for (const [k, v] of Object.entries(p.trackNames)) {
      const j = Number(k);
      if (j !== index) names[String(map(j)[0])] = v; // the split track's own rename doesn't fit its parts
    }
    p.trackNames = names;
  }
  return p;
}

/**
 * Split track `index` of a score into several tracks (staves, voices or chord top/bottom).
 * The score before the first edit is kept for "Undo".
 */
export async function splitTrack(
  id: string,
  index: number,
  mode: SplitMode,
  staff?: number,
): Promise<{ names: string[]; record: ScoreRecord }> {
  const rec = await db.scores.get(id);
  if (!rec) throw new Error('Score not found');
  const xml = musicXmlText(rec);
  const part = analyzeParts(xml)[index];
  if (!part) throw new Error('Track not found');
  const res = splitPart(xml, part.id, mode, { staff });
  const prefs = remapPrefs(rec.prefs, index, res.names.length);
  const after: ScoreRecord = {
    ...rec,
    data: new TextEncoder().encode(res.xml).buffer as ArrayBuffer,
    originalData: rec.originalData ?? rec.data,
    prefs,
    tracks: displayTracks(res.xml, prefs),
  };
  await db.scores.put(after);
  await rewriteScoreFiles(rec, after).catch(() => {});
  return { names: res.names, record: after };
}

/** Restore the score as it was before any split (per-track settings are reset). */
export async function undoEdits(id: string): Promise<void> {
  const rec = await db.scores.get(id);
  if (!rec?.originalData) return;
  const { trackNames: _n, muted: _m, solo: _s, pianoTracks: _p, trackView: _v, ...keep } = rec.prefs ?? {};
  const restored: ScoreRecord = { ...rec, data: rec.originalData, prefs: keep };
  delete restored.originalData;
  let tracks = rec.tracks;
  try {
    tracks = partNamesOf(musicXmlText(restored));
  } catch {
    /* keep */
  }
  restored.tracks = tracks;
  await db.scores.put(restored);
  await rewriteScoreFiles(rec, restored).catch(() => {});
}
