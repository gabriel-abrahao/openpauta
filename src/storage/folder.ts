/**
 * Optional storage folder chosen by the user (Chrome/Edge desktop).
 * The library is mirrored there in the portable layout (see libraryFormat.ts) and the
 * OCR models are stored there instead of the browser cache. The browser database stays
 * the working copy; the folder survives clearing browser data and can be backed up/synced.
 */
import { db, type Collection, type ScoreRecord } from '../library/db';
import { type FsDirHandle, folderPickerSupported, pickFolder, readFile, removeFile, writeFile } from './fsAccess';
import { earIsEmpty, exportEarData, mergeEarData } from '../ear/progress';
import { filesFor, fromEntry, parseJson, toJson } from './libraryFormat';

const KEY = 'storageFolder';
let cached: FsDirHandle | null | undefined;
const listeners = new Set<() => void>();

export const folderSupported = folderPickerSupported;

export function onFolderChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((f) => f());

export async function getFolder(): Promise<FsDirHandle | null> {
  if (cached !== undefined) return cached;
  const row = await db.kv.get(KEY).catch(() => undefined);
  cached = (row?.value as FsDirHandle | undefined) ?? null;
  return cached;
}

export type FolderState = 'none' | 'granted' | 'needs-permission';

export async function folderState(): Promise<{ state: FolderState; name?: string }> {
  const h = await getFolder();
  if (!h) return { state: 'none' };
  const p = await h.queryPermission({ mode: 'readwrite' }).catch(() => 'denied' as PermissionState);
  return { state: p === 'granted' ? 'granted' : 'needs-permission', name: h.name };
}

/** The folder, only if we may write to it without asking. */
export async function grantedFolder(): Promise<FsDirHandle | null> {
  const h = await getFolder();
  if (!h) return null;
  return (await h.queryPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted' ? h : null;
}

/** Must be called from a user gesture (button click). */
export async function reconnectFolder(): Promise<boolean> {
  const h = await getFolder();
  if (!h) return false;
  const ok = (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
  if (ok) {
    await syncFolder();
    notify();
  }
  return ok;
}

/** Let the user pick a folder (user gesture). Returns the folder name. */
export async function chooseFolder(): Promise<string> {
  const h = await pickFolder();
  await db.kv.put({ key: KEY, value: h });
  cached = h;
  await syncFolder();
  notify();
  return h.name;
}

export async function forgetFolder(): Promise<void> {
  await db.kv.delete(KEY);
  cached = null;
  notify();
}

let syncing: Promise<SyncResult> | null = null;
let again = false;
export interface SyncResult {
  restored: number;
  written: number;
}

/**
 * Two-way merge: scores in the folder but not in the browser are restored (e.g. after the
 * browser data was cleared, or on another computer), scores only in the browser are written.
 */
export function syncFolder(): Promise<SyncResult> {
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    const dir = await grantedFolder();
    if (!dir) return { restored: 0, written: 0 };
    let restored = 0;
    let written = 0;
    const lib = parseJson(await ((await readFile(dir, 'library.json'))?.text() ?? Promise.resolve('')));
    const records = await db.scores.toArray();
    const byId = new Set(records.map((r) => r.id));
    const byHash = new Set(records.map((r) => r.hash));
    for (const e of lib?.scores ?? []) {
      if (byId.has(e.id) || byHash.has(e.hash)) continue;
      const src = await readFile(dir, e.sourceFile);
      const data = e.dataFile ? await readFile(dir, e.dataFile) : src;
      if (!src || !data) continue;
      const orig = e.originalFile ? await readFile(dir, e.originalFile) : null;
      await db.scores
        .add(fromEntry(e, src, await data.arrayBuffer(), orig ? await orig.arrayBuffer() : undefined))
        .then(() => restored++, () => {});
    }
    for (const r of await db.scores.toArray()) {
      const f = filesFor(r);
      if (!(await readFile(dir, f.sourceFile))) {
        await writeFile(dir, f.sourceFile, r.source);
        written++;
      }
      if (f.dataFile && !(await readFile(dir, f.dataFile))) await writeFile(dir, f.dataFile, r.data);
      if (f.originalFile && r.originalData && !(await readFile(dir, f.originalFile))) await writeFile(dir, f.originalFile, r.originalData);
    }
    if (restored) await restoreCollections(lib?.collections ?? []);
    // Ear trainer data from the folder, only into a browser that has none yet (a deliberate local reset must not come back).
    if (lib?.ear && (await earIsEmpty())) await mergeEarData(lib.ear);
    await writeFile(dir, 'library.json', JSON.stringify(toJson(await db.scores.toArray(), await db.collections.toArray(), await exportEarData()), null, 1));
    return { restored, written };
  })().finally(() => {
    syncing = null;
    if (again) {
      again = false;
      void syncFolder();
    }
  });
  return syncing;
}

/** Collections found in the folder that this browser lacks (fresh browser): added, keeping only songs that exist here. */
async function restoreCollections(list: Collection[]): Promise<void> {
  const have = new Set((await db.collections.toArray()).map((c) => c.id));
  const ids = new Set((await db.scores.toArray()).map((r) => r.id));
  for (const c of list) {
    if (have.has(c.id)) continue;
    await db.collections.add({ ...c, songIds: c.songIds.filter((i) => ids.has(i)) }).catch(() => {});
  }
}

/** Remove a deleted score's files from the folder (otherwise the next sync would restore it). */
export async function removeFromFolder(r: ScoreRecord): Promise<void> {
  const dir = await grantedFolder();
  if (!dir) return;
  const f = filesFor(r);
  await removeFile(dir, f.sourceFile);
  if (f.dataFile) await removeFile(dir, f.dataFile);
  if (f.originalFile) await removeFile(dir, f.originalFile);
  await writeFile(dir, 'library.json', JSON.stringify(toJson(await db.scores.toArray(), await db.collections.toArray(), await exportEarData()), null, 1));
}

/**
 * After a score was edited (or an edit undone): rewrite its data files in the folder, since the
 * regular sync only writes files that are missing. `before` is the record before the change.
 */
export async function rewriteScoreFiles(before: ScoreRecord, after: ScoreRecord): Promise<void> {
  const dir = await grantedFolder();
  if (!dir) return;
  const old = filesFor(before);
  const now = filesFor(after);
  for (const p of [old.dataFile, old.originalFile]) if (p && p !== now.dataFile && p !== now.originalFile) await removeFile(dir, p);
  if (now.dataFile) await writeFile(dir, now.dataFile, after.data);
  if (now.originalFile && after.originalData) await writeFile(dir, now.originalFile, after.originalData);
  await writeFile(dir, 'library.json', JSON.stringify(toJson(await db.scores.toArray(), await db.collections.toArray(), await exportEarData()), null, 1));
}

let pendingWrite: number | undefined;
/** Debounced metadata write after small changes (settings per score). */
export function scheduleFolderSync(): void {
  clearTimeout(pendingWrite);
  pendingWrite = window.setTimeout(() => void syncFolder().catch(() => {}), 1500);
}
