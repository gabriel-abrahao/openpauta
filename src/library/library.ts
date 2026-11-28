import { db, type ScorePrefs, type ScoreRecord } from './db';
import { findImporter } from '../importers';
import { removeFromFolder, scheduleFolderSync } from '../storage/folder';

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
  return [s.title, s.composer ?? '', s.sourceName, ...s.tracks].some((x) => x.toLowerCase().includes(q));
}
