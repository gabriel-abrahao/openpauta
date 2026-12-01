/** Imports the songs of a collection zip (see src/storage/collectionZip.ts), skipping songs already in the library. */
import { addToCollection, addFile, createCollection, listCollections, updateScoreInfo } from './library';
import { findExisting, type ZipContents } from '../storage/collectionZip';
import { scheduleFolderSync } from '../storage/folder';

export interface ZipImportResult {
  added: number;
  already: number;
  failed: string[];
  /** Name of the collection the songs went into (undefined = plain import). */
  collection?: string;
  ids: string[];
}

export type ZipTarget = { mode: 'new'; name: string } | { mode: 'existing'; id: string } | null;

export async function importZipSongs(zip: ZipContents, target: ZipTarget, onProgress?: (text: string) => void): Promise<ZipImportResult> {
  const res: ZipImportResult = { added: 0, already: 0, failed: [], ids: [] };
  const n = zip.songs.length;
  for (let i = 0; i < n; i++) {
    const s = zip.songs[i];
    const base = s.path.split('/').pop() || `song-${i + 1}.musicxml`;
    onProgress?.(`Importing ${i + 1} of ${n}: ${s.title ?? base}`);
    await new Promise((r) => setTimeout(r)); // let the UI breathe between songs
    try {
      const have = await findExisting(s);
      if (have) {
        res.already++;
        res.ids.push(have.id);
        continue;
      }
      const out = await addFile(new File([s.bytes as BlobPart], base, { type: 'application/vnd.recordare.musicxml+xml' }));
      if (out.ok) {
        res.added++;
        res.ids.push(out.record.id);
        if (s.title && (s.title !== out.record.title || s.subtitle)) await updateScoreInfo(out.record.id, { title: s.title, subtitle: s.subtitle });
      } else if (out.duplicate && out.existingId) {
        res.already++;
        res.ids.push(out.existingId);
      } else res.failed.push(`${base}: ${out.error}`);
    } catch (e) {
      res.failed.push(`${base}: ${(e as Error).message}`);
    }
  }
  res.ids = [...new Set(res.ids)];
  if (target && res.ids.length) {
    if (target.mode === 'existing') {
      const c = (await listCollections()).find((x) => x.id === target.id);
      if (c) {
        await addToCollection(c.id, res.ids);
        res.collection = c.name;
      }
    } else {
      // Same name but the user asked for a new one: make the name unique.
      const names = new Set((await listCollections()).map((c) => c.name.toLowerCase()));
      let name = target.name;
      for (let k = 2; names.has(name.toLowerCase()); k++) name = `${target.name} (${k})`;
      await createCollection(name, res.ids);
      res.collection = name;
    }
  }
  scheduleFolderSync();
  return res;
}
