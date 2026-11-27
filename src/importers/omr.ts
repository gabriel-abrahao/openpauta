import * as alphaTab from '@coderline/alphatab';
import { getSettings } from '../settings';
import type { Importer, ImportResult } from './types';

const EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'];

const ext = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();
const stripExt = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(0, name.lastIndexOf('.')) : name);

export async function checkOmrServer(url: string): Promise<string> {
  const r = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(5000) });
  const j = (await r.json()) as { ok?: boolean; engine?: string };
  if (!j.ok) throw new Error('Server answered but is not ready');
  return j.engine ?? 'unknown engine';
}

let sameOriginProbe: Promise<string | undefined> | undefined;

/**
 * The OCR server to use: the one set in settings, or the server this page is
 * served from (the packaged desktop app serves the player and OCR together).
 */
export function resolveOmrServer(): Promise<string | undefined> {
  const configured = getSettings().omrServerUrl?.trim();
  if (configured) return Promise.resolve(configured);
  sameOriginProbe ??= checkOmrServer(location.origin)
    .then(() => location.origin)
    .catch(() => undefined);
  return sameOriginProbe;
}

/**
 * Optical music recognition: sends a PDF/image to the user's local OMR server
 * (see omr-server/) and stores the returned MusicXML. Results are marked
 * "needs review" because OMR output usually has some errors.
 */
export const omrImporter: Importer = {
  id: 'omr',
  extensions: EXTENSIONS,
  accepts(file) {
    return EXTENSIONS.includes(ext(file.name));
  },
  async import(file): Promise<ImportResult> {
    const base = await resolveOmrServer();
    if (!base) throw new Error('PDF/image import needs an OCR server. Set it in the library settings (⚙).');
    let res: Response;
    try {
      res = await fetch(new URL('/omr', base), {
        method: 'POST',
        headers: { 'X-Filename': file.name, 'Content-Type': 'application/octet-stream' },
        body: file,
      });
    } catch {
      throw new Error(`Could not reach the OCR server at ${base}`);
    }
    const j = (await res.json().catch(() => ({}))) as { musicxml?: string; warnings?: string[]; pages?: number; error?: string };
    if (!res.ok || !j.musicxml) throw new Error(`OCR failed: ${j.error ?? res.statusText}`);

    const data = new TextEncoder().encode(j.musicxml);
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, new alphaTab.Settings());
    const title = score.title?.trim();
    return {
      data: data.buffer as ArrayBuffer,
      title: title && title !== 'Untitled' ? title : stripExt(file.name),
      composer: score.artist?.trim() || undefined,
      tracks: score.tracks.map((t, i) => t.name?.trim() || `Track ${i + 1}`),
      status: 'needs-review',
      warnings: [`Recognized from ${j.pages ?? 1} page(s)`, ...(j.warnings ?? [])],
    };
  },
};
