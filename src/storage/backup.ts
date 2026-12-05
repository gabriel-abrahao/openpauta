/** Library backup file (.smplib = zip in the portable layout). Works on every platform. */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { db } from '../library/db';
import { exportEarData, mergeEarData } from '../ear/progress';
import { filesFor, fromEntry, parseJson, toJson } from './libraryFormat';

export const BACKUP_EXT = '.smplib';

export async function exportLibrary(): Promise<{ blob: Blob; name: string; count: number }> {
  const records = await db.scores.toArray();
  const collections = await db.collections.toArray();
  const files: Zippable = { 'library.json': strToU8(JSON.stringify(toJson(records, collections, await exportEarData()), null, 1)) };
  for (const r of records) {
    const f = filesFor(r);
    files[f.sourceFile] = [new Uint8Array(await r.source.arrayBuffer()), { level: 0 }];
    if (f.dataFile) files[f.dataFile] = new Uint8Array(r.data);
    if (f.originalFile && r.originalData) files[f.originalFile] = new Uint8Array(r.originalData);
  }
  const zip = zipSync(files, { level: 6 });
  const date = new Date().toISOString().slice(0, 10);
  return { blob: new Blob([zip as BlobPart], { type: 'application/zip' }), name: `openpauta-library-${date}${BACKUP_EXT}`, count: records.length };
}

export function isBackupFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(BACKUP_EXT);
}

/** Restores scores from a backup; existing scores (same content) are kept as they are. */
export async function importLibrary(file: File): Promise<{ added: number; skipped: number; collections: number }> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const lib = files['library.json'] ? parseJson(strFromU8(files['library.json'])) : null;
  if (!lib) throw new Error('Not an OpenPauta backup');
  let added = 0;
  let skipped = 0;
  /** Song id in the backup → id of the same song in this library (a song with identical content may have another id here). */
  const localId = new Map<string, string>();
  for (const e of lib.scores) {
    const src = files[e.sourceFile];
    const data = e.dataFile ? files[e.dataFile] : src;
    const existing = await db.scores.where('hash').equals(e.hash).first();
    if (existing) localId.set(e.id, existing.id);
    if (!src || !data || existing) {
      skipped++;
      continue;
    }
    localId.set(e.id, e.id);
    const name = e.sourceFile.split('/').pop()!;
    const orig = e.originalFile ? files[e.originalFile] : undefined;
    await db.scores.add(
      fromEntry(e, new File([src as BlobPart], e.sourceName || name), data.slice().buffer as ArrayBuffer, orig?.slice().buffer as ArrayBuffer | undefined),
    );
    added++;
  }
  // Collections: new ones are created, ones with the same id get the missing songs appended.
  let collections = 0;
  for (const c of lib.collections ?? []) {
    const songIds = [...new Set(c.songIds.map((i) => localId.get(i)).filter((i): i is string => !!i))];
    const have = await db.collections.get(c.id);
    if (!have) {
      await db.collections.add({ id: c.id, name: c.name, createdAt: c.createdAt ?? Date.now(), updatedAt: Date.now(), songIds });
      collections++;
    } else {
      const known = new Set(have.songIds);
      const more = songIds.filter((i) => !known.has(i));
      if (more.length) await db.collections.update(c.id, { songIds: [...have.songIds, ...more], updatedAt: Date.now() });
    }
  }
  // Ear trainer: progress/settings are merged (old backups have no `ear` field: nothing happens).
  await mergeEarData(lib.ear);
  return { added, skipped, collections };
}

export function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
