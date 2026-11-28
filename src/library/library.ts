import { db, type ScorePrefs, type ScoreRecord } from './db';
import { findImporter } from '../importers';
import { removeFromFolder, rewriteScoreFiles, scheduleFolderSync } from '../storage/folder';
import { musicXmlText } from '../storage/exportScore';
import { analyzeParts, splitPart, type SplitMode } from '../score/splitVoices';

export type AddOutcome =
  | { file: string; ok: true; record: ScoreRecord }
  | { file: string; ok: false; duplicate?: boolean; error: string };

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
  if (existing) return { file: file.name, ok: false, duplicate: true, error: `Already in library as "${existing.title}"` };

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
  await db.scores.delete(id);
  if (rec) await removeFromFolder(rec).catch(() => {});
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
