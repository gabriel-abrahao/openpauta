/** Export a score from the library: the MusicXML the player uses, or the original file. */
import { strFromU8, unzipSync } from 'fflate';
import type { ScoreRecord } from '../library/db';
import { download } from './backup';

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'score';
}

/** Plain MusicXML text of a score; compressed .mxl data is unpacked. */
export function musicXmlText(rec: ScoreRecord): string {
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

export function exportMusicXml(rec: ScoreRecord) {
  const file = new File([musicXmlText(rec)], `${safeName(rec.title)}.musicxml`, {
    type: 'application/vnd.recordare.musicxml+xml',
  });
  return shareOrDownload(file);
}

export function exportOriginal(rec: ScoreRecord) {
  const name = rec.sourceName || `${safeName(rec.title)}.bin`;
  const file = new File([rec.source], name, { type: rec.source.type || 'application/octet-stream' });
  return shareOrDownload(file);
}
