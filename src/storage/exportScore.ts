/** Export a score from the library: the MusicXML the player uses, or the original file. */
import { strFromU8, unzipSync } from 'fflate';
import type { ScoreRecord } from '../library/db';
import { download } from './backup';
import { padAnacrusis } from '../score/anacrusis';

export function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'score';
}

/** Plain MusicXML text of a score as stored, with the pickup (anacrusis) bar padded so notes sit at its end. */
export function musicXmlText(rec: ScoreRecord): string {
  return padAnacrusis(rawMusicXmlText(rec)).xml;
}

/** MusicXML bytes for the player: the stored bytes, or padded plain text when a pickup bar needed fixing. */
export function playerBytes(data: ArrayBuffer | Uint8Array): Uint8Array {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  try {
    const r = padAnacrusis(rawMusicXmlText({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } as ScoreRecord));
    return r.changed ? new TextEncoder().encode(r.xml) : bytes;
  } catch {
    return bytes; // not MusicXML: leave untouched
  }
}

/** Plain MusicXML text of a score; compressed .mxl data is unpacked. */
export function rawMusicXmlText(rec: ScoreRecord): string {
  const bytes = new Uint8Array(rec.data);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // .mxl = zip: META-INF/container.xml names the root file
    const files = unzipSync(bytes);
    const container = files['META-INF/container.xml'] ? strFromU8(files['META-INF/container.xml']) : '';
    const root = /full-path="([^"]+)"/.exec(container)?.[1];
    const name =
      (root && files[root] ? root : undefined) ??
      Object.keys(files).find((f) => !f.startsWith('META-INF/') && /\.(musicxml|xml)$/i.test(f));
    if (!name) throw new Error('No MusicXML found inside the compressed file');
    return strFromU8(files[name]);
  }
  return new TextDecoder().decode(bytes);
}

/** Share (Android share sheet etc.) when possible, otherwise download. */
export async function shareOrDownload(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mobile && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      // fall back to a download (e.g. share not allowed for this file type)
    }
  }
  download(file, file.name);
  return 'downloaded';
}

/**
 * Write the library title/subtitle into the MusicXML (movement-title, work-title and
 * title/subtitle credits, which is where notation apps — and alphaTab — read them).
 */
export function withTitles(xml: string, title: string, subtitle?: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (!root || doc.getElementsByTagName('parsererror').length) return xml;
  const firstOf = (tag: string) => Array.from(root.children).find((c) => c.localName === tag) ?? null;
  const insertBeforePartList = (el: Element) => root.insertBefore(el, firstOf('identification') ?? firstOf('defaults') ?? firstOf('credit') ?? firstOf('part-list'));

  let work = firstOf('work');
  if (!work) {
    work = doc.createElement('work');
    root.insertBefore(work, root.firstElementChild);
  }
  let wt = Array.from(work.children).find((c) => c.localName === 'work-title');
  if (!wt) wt = work.appendChild(doc.createElement('work-title'));
  wt.textContent = title;
  let mt = firstOf('movement-title');
  if (!mt) {
    mt = doc.createElement('movement-title');
    insertBeforePartList(mt);
  }
  mt.textContent = title;

  const setCredit = (type: string, text: string | undefined) => {
    const credits = Array.from(root.children).filter(
      (c) => c.localName === 'credit' && Array.from(c.children).some((k) => k.localName === 'credit-type' && k.textContent === type),
    );
    if (!text) return credits.forEach((c) => c.remove());
    let credit = credits[0];
    if (!credit) {
      credit = doc.createElement('credit');
      credit.setAttribute('page', '1');
      const ct = doc.createElement('credit-type');
      ct.textContent = type;
      credit.append(ct, doc.createElement('credit-words'));
      root.insertBefore(credit, firstOf('part-list'));
    }
    const words = Array.from(credit.children).filter((k) => k.localName === 'credit-words');
    words.forEach((w, i) => (i === 0 ? (w.textContent = text) : w.remove()));
  };
  setCredit('title', title);
  setCredit('subtitle', subtitle);
  return new XMLSerializer().serializeToString(doc);
}

export function exportMusicXml(rec: ScoreRecord) {
  const file = new File([withTitles(musicXmlText(rec), rec.title, rec.subtitle)], `${safeName(rec.title)}.musicxml`, {
    type: 'application/vnd.recordare.musicxml+xml',
  });
  return shareOrDownload(file);
}

export function exportOriginal(rec: ScoreRecord) {
  const name = rec.sourceName || `${safeName(rec.title)}.bin`;
  const file = new File([rec.source], name, { type: rec.source.type || 'application/octet-stream' });
  return shareOrDownload(file);
}
