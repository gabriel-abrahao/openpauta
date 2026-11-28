/** Library backup file (.smplib = zip in the portable layout). Works on every platform. */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { db } from '../library/db';
import { filesFor, fromEntry, parseJson, toJson } from './libraryFormat';

export const BACKUP_EXT = '.smplib';

export async function exportLibrary(): Promise<{ blob: Blob; name: string; count: number }> {
  const records = await db.scores.toArray();
  const files: Zippable = { 'library.json': strToU8(JSON.stringify(toJson(records), null, 1)) };
  for (const r of records) {
    const f = filesFor(r);
    files[f.sourceFile] = [new Uint8Array(await r.source.arrayBuffer()), { level: 0 }];
    if (f.dataFile) files[f.dataFile] = new Uint8Array(r.data);
    if (f.originalFile && r.originalData) files[f.originalFile] = new Uint8Array(r.originalData);
  }
  const zip = zipSync(files, { level: 6 });
  const date = new Date().toISOString().slice(0, 10);
  return { blob: new Blob([zip as BlobPart], { type: 'application/zip' }), name: `sheet-music-library-${date}${BACKUP_EXT}`, count: records.length };
}

export function isBackupFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(BACKUP_EXT);
}

/** Restores scores from a backup; existing scores (same content) are kept as they are. */
export async function importLibrary(file: File): Promise<{ added: number; skipped: number }> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const lib = files['library.json'] ? parseJson(strFromU8(files['library.json'])) : null;
  if (!lib) throw new Error('Not a Sheet Music Player backup');
  let added = 0;
  let skipped = 0;
  for (const e of lib.scores) {
    const src = files[e.sourceFile];
    const data = e.dataFile ? files[e.dataFile] : src;
    if (!src || !data || (await db.scores.where('hash').equals(e.hash).count())) {
      skipped++;
      continue;
    }
    const name = e.sourceFile.split('/').pop()!;
    const orig = e.originalFile ? files[e.originalFile] : undefined;
    await db.scores.add(
      fromEntry(e, new File([src as BlobPart], e.sourceName || name), data.slice().buffer as ArrayBuffer, orig?.slice().buffer as ArrayBuffer | undefined),
    );
    added++;
  }
  return { added, skipped };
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
