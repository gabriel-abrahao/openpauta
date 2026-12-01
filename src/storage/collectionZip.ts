/**
 * Collection zip (setlist / song book) — format "openpauta-collection", version 1.
 *
 *   01-Title.musicxml        one MusicXML file per song, in collection order
 *   02-Other song.musicxml   (numeric prefix keeps the order in any file manager; names are sanitised and unique)
 *   openpauta-collection.json
 *   README.txt               one line about the file, plus the songs that could not be exported (if any)
 *
 * Manifest: { format: 'openpauta-collection', version: 1, name, createdAt (ISO), 
 *             songs: [{ file, title, subtitle?, order }], skipped?: [{ title, reason }] }
 *
 * Importing accepts any zip holding .musicxml/.xml/.mxl files, with or without the manifest;
 * junk (__MACOSX, hidden files, other file types) is ignored. See docs/collections.md.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { db, type ScoreRecord } from '../library/db';
import { musicXmlText, safeName, withTitles } from './exportScore';

export const COLLECTION_FORMAT = 'openpauta-collection';
export const MANIFEST_NAME = 'openpauta-collection.json';
const MUSIC_EXT = /\.(musicxml|xml|mxl)$/i;
const OTHER_SCORE_EXT = /\.(pdf|png|jpe?g|webp|tiff?|bmp|gif)$/i;

export interface ManifestSong {
  file: string;
  title: string;
  subtitle?: string;
  order: number;
}
export interface CollectionManifest {
  format: typeof COLLECTION_FORMAT;
  version: 1;
  name: string;
  createdAt: string;
  songs: ManifestSong[];
  skipped?: { title: string; reason: string }[];
}

/** Builds the zip for songs given in order. Songs that cannot be converted are listed, not fatal. */
export function buildCollectionZip(name: string, records: ScoreRecord[]): { file: File; exported: number; skipped: { title: string; reason: string }[] } {
  const files: Zippable = {};
  const songs: ManifestSong[] = [];
  const skipped: { title: string; reason: string }[] = [];
  const width = Math.max(2, String(records.length).length);
  for (const rec of records) {
    try {
      const xml = withTitles(musicXmlText(rec), rec.title, rec.subtitle);
      const order = songs.length + 1;
      const file = `${String(order).padStart(width, '0')}-${safeName(rec.title)}.musicxml`;
      files[file] = strToU8(xml);
      songs.push({ file, title: rec.title, ...(rec.subtitle ? { subtitle: rec.subtitle } : {}), order });
    } catch (e) {
      skipped.push({ title: rec.title, reason: (e as Error).message || 'could not be converted to MusicXML' });
    }
  }
  const manifest: CollectionManifest = {
    format: COLLECTION_FORMAT,
    version: 1,
    name,
    createdAt: new Date().toISOString(),
    songs,
    ...(skipped.length ? { skipped } : {}),
  };
  files[MANIFEST_NAME] = strToU8(JSON.stringify(manifest, null, 1));
  const readme =
    `Collection "${name}" exported from OpenPauta (https://github.com/gabriel-abrahao/openpauta). ` +
    `Import this zip in the library to get the songs back as a collection.\n` +
    (skipped.length ? `\nNot exported:\n${skipped.map((s) => `- ${s.title}: ${s.reason}`).join('\n')}\n` : '');
  files['README.txt'] = strToU8(readme);
  const zip = zipSync(files, { level: 6 });
  return { file: new File([zip as BlobPart], `${safeName(name)}.zip`, { type: 'application/zip' }), exported: songs.length, skipped };
}

// ---- reading ----

export function isCollectionZip(file: File): boolean {
  return /\.zip$/i.test(file.name);
}

export interface ZipSong {
  /** Path inside the zip. */
  path: string;
  bytes: Uint8Array;
  title?: string;
  subtitle?: string;
  order: number;
}
export interface ZipContents {
  /** Name from the manifest, else the zip's file name without ".zip". */
  name: string;
  hasManifest: boolean;
  songs: ZipSong[];
  /** PDFs / images found (not imported from zips). */
  otherScores: number;
}

function isJunk(path: string): boolean {
  const parts = path.split('/');
  return parts[0] === '__MACOSX' || parts.some((p) => p.startsWith('.')) || path.endsWith('/');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export async function readCollectionZip(file: File): Promise<ZipContents> {
  const buf = new Uint8Array(await file.arrayBuffer());
  // Only unpack what we need (the filter skips everything else without decompressing it).
  const entries = unzipSync(buf, {
    filter: (f) => !isJunk(f.name) && (MUSIC_EXT.test(f.name) || f.name.split('/').pop() === MANIFEST_NAME || OTHER_SCORE_EXT.test(f.name)),
  });
  let manifest: CollectionManifest | null = null;
  const mKey = Object.keys(entries).find((k) => k.split('/').pop() === MANIFEST_NAME);
  if (mKey) {
    try {
      const m = JSON.parse(strFromU8(entries[mKey])) as CollectionManifest;
      if (m && m.format === COLLECTION_FORMAT && Array.isArray(m.songs)) manifest = m;
    } catch {
      /* treated as no manifest */
    }
  }
  const mDir = mKey && mKey.includes('/') ? mKey.slice(0, mKey.lastIndexOf('/') + 1) : '';
  const musicPaths = Object.keys(entries).filter((k) => MUSIC_EXT.test(k));
  const songs: ZipSong[] = [];
  if (manifest) {
    for (const s of manifest.songs) {
      const bytes = entries[mDir + s.file] ?? entries[s.file];
      if (bytes && typeof s.file === 'string') songs.push({ path: s.file, bytes, title: s.title, subtitle: s.subtitle, order: Number(s.order) || songs.length + 1 });
    }
    // music files the manifest forgot are appended
    const listed = new Set(songs.map((s) => s.path));
    for (const p of musicPaths.sort(collator.compare)) if (!listed.has(p) && !listed.has(p.slice(mDir.length))) songs.push({ path: p, bytes: entries[p], order: songs.length + 1 });
    songs.sort((a, b) => a.order - b.order);
  } else {
    for (const p of musicPaths.sort((a, b) => collator.compare(a, b))) songs.push({ path: p, bytes: entries[p], order: songs.length + 1 });
  }
  return {
    name: (manifest?.name?.trim() || file.name.replace(/\.zip$/i, '')).slice(0, 80) || 'Collection',
    hasManifest: !!manifest,
    songs,
    otherScores: Object.keys(entries).filter((k) => OTHER_SCORE_EXT.test(k)).length,
  };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Is a song with this content already in the library? Matches the original file's hash (a plain re-import)
 * and, for files made by our own export, the exported XML of a same-titled song.
 */
export async function findExisting(song: ZipSong): Promise<ScoreRecord | undefined> {
  const hash = await sha256Hex(song.bytes);
  const byHash = await db.scores.where('hash').equals(hash).first();
  if (byHash || !song.title) return byHash;
  for (const rec of await db.scores.where('title').equals(song.title).toArray()) {
    try {
      const xml = strToU8(withTitles(musicXmlText(rec), rec.title, rec.subtitle));
      if ((await sha256Hex(xml)) === hash) return rec;
    } catch {
      /* not exportable */
    }
  }
  return undefined;
}
