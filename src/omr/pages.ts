/**
 * Several images/PDFs combined into one score ("pages bundle").
 *
 * The bundle is a zip that keeps the user's original files plus the chosen page order:
 *   pages.json   { format, title, titleFromUser, pages: [{ file, page? }] }   (page = 1-based PDF page)
 *   files/…      the original images / PDFs, unchanged
 * It is stored as the score's source (`<title>.pages.zip`), so the folder mirror and backups
 * keep the originals, and OCR (on-device or server) reads the pages in this order.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

export const PAGES_FORMAT = 'sheet-music-player-pages';
export const PAGES_SUFFIX = '.pages.zip';

export interface PageRef {
  /** The original file this page comes from. */
  file: File;
  /** 1-based page number for PDFs; undefined for images. */
  page?: number;
}

export interface PagesMeta {
  format: typeof PAGES_FORMAT;
  title: string;
  /** True when the user typed the title (then it wins over a detected title). */
  titleFromUser: boolean;
  pages: { file: string; page?: number }[];
}

export const isPdf = (f: { name: string }) => /\.pdf$/i.test(f.name);
export const isImage = (f: { name: string }) => /\.(png|jpe?g|webp)$/i.test(f.name);
export const isPagesBundle = (f: { name: string }) => f.name.toLowerCase().endsWith(PAGES_SUFFIX);

/** "IMG_2", "IMG_10" sort naturally (screenshots are usually timestamp-named). */
export function naturalCompare(a: File, b: File): number {
  const c = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  return c !== 0 ? c : a.lastModified - b.lastModified;
}

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60) || 'Score';
}

export async function makePagesBundle(pages: PageRef[], title: string, titleFromUser: boolean): Promise<File> {
  const files: Zippable = {};
  const names = new Map<File, string>();
  let n = 0;
  for (const p of pages) {
    if (names.has(p.file)) continue;
    const name = `files/${String(++n).padStart(2, '0')}-${safeName(p.file.name)}`;
    names.set(p.file, name);
    files[name] = [new Uint8Array(await p.file.arrayBuffer()), { level: 0 }]; // images/PDFs are compressed already
  }
  const meta: PagesMeta = {
    format: PAGES_FORMAT,
    title,
    titleFromUser,
    pages: pages.map((p) => ({ file: names.get(p.file)!, ...(p.page ? { page: p.page } : {}) })),
  };
  files['pages.json'] = strToU8(JSON.stringify(meta, null, 1));
  return new File([zipSync(files) as BlobPart], `${safeName(title)}${PAGES_SUFFIX}`, { type: 'application/zip' });
}

export async function readPagesBundle(bundle: File): Promise<{ meta: PagesMeta; pages: PageRef[] }> {
  const z = unzipSync(new Uint8Array(await bundle.arrayBuffer()));
  const meta = z['pages.json'] ? (JSON.parse(strFromU8(z['pages.json'])) as PagesMeta) : null;
  if (!meta || meta.format !== PAGES_FORMAT) throw new Error('Not a page bundle');
  const files = new Map<string, File>();
  const pages: PageRef[] = [];
  for (const p of meta.pages) {
    let f = files.get(p.file);
    if (!f) {
      const bytes = z[p.file];
      if (!bytes) throw new Error(`Page file missing in bundle: ${p.file}`);
      f = new File([bytes as BlobPart], p.file.split('/').pop()!.replace(/^\d+-/, ''));
      files.set(p.file, f);
    }
    pages.push({ file: f, page: p.page });
  }
  return { meta, pages };
}
