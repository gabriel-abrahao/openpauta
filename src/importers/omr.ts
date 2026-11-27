import * as alphaTab from '@coderline/alphatab';
import { getSettings } from '../settings';
import {
  cancelLocalOcr,
  canRunLocalOcr,
  countPdfPages,
  getLocalOcrStatus,
  hasMeasuredSpeed,
  recognizeLocally,
  secondsPerPage,
} from '../omr/local';
import { askOcrConsent, OcrPanel } from '../ui/ocrPanel';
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
    return base ? importViaServer(file, base) : importLocally(file);
  },
};

async function pageCount(file: File): Promise<number> {
  return /\.pdf$/i.test(file.name) ? countPdfPages(file).catch(() => 1) : 1;
}

async function importViaServer(file: File, base: string): Promise<ImportResult> {
  const pages = await pageCount(file);
  const ctrl = new AbortController();
  const panel = new OcrPanel(`Reading "${file.name}" on the OCR server`, {
    downloadBytes: 0,
    pages,
    secPerPage: 15,
    serverMode: true,
    onCancel: () => ctrl.abort(),
  });
  try {
    let res: Response;
    try {
      res = await fetch(new URL('/omr', base), {
        method: 'POST',
        headers: { 'X-Filename': file.name, 'Content-Type': 'application/octet-stream' },
        body: file,
        signal: ctrl.signal,
      });
    } catch {
      throw new Error(ctrl.signal.aborted ? 'OCR cancelled' : `Could not reach the OCR server at ${base}`);
    }
    const j = (await res.json().catch(() => ({}))) as { musicxml?: string; warnings?: string[]; pages?: number; error?: string };
    if (!res.ok || !j.musicxml) throw new Error(`OCR failed: ${j.error ?? res.statusText}`);
    return toResult(file, j.musicxml, j.pages ?? pages, j.warnings ?? []);
  } finally {
    panel.close();
  }
}

async function importLocally(file: File): Promise<ImportResult> {
  if (!canRunLocalOcr())
    throw new Error('On-device OCR needs Chrome or Edge (version 137+). Alternatively set an OCR server in settings (⚙).');
  const status = await getLocalOcrStatus();
  if (!status.available) throw new Error('On-device OCR is not available on this site. Set an OCR server in settings (⚙).');
  const pages = await pageCount(file);
  // Ask before anything heavy happens whenever there is something to download.
  if (status.missingBytes > 0) {
    const ok = await askOcrConsent({
      missingBytes: status.missingBytes,
      totalBytes: status.totalBytes,
      pages,
      secPerPage: secondsPerPage(),
      measured: hasMeasuredSpeed(),
    });
    if (!ok) throw new Error('OCR cancelled');
  }
  const panel = new OcrPanel(`Reading "${file.name}"`, {
    downloadBytes: status.missingBytes,
    pages,
    secPerPage: secondsPerPage(),
    onCancel: cancelLocalOcr,
  });
  try {
    const r = await recognizeLocally(file, (p) => panel.update(p));
    const warnings = r.skipped.length ? [`No music recognized on page(s) ${r.skipped.join(', ')}`] : [];
    return toResult(file, r.xml, r.pages, warnings);
  } finally {
    panel.close();
  }
}

function toResult(file: File, musicxml: string, pages: number, warnings: string[]): ImportResult {
    const data = new TextEncoder().encode(musicxml);
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, new alphaTab.Settings());
    const title = score.title?.trim();
    return {
      data: data.buffer as ArrayBuffer,
      title: title && title !== 'Untitled' ? title : stripExt(file.name),
      composer: score.artist?.trim() || undefined,
      tracks: score.tracks.map((t, i) => t.name?.trim() || `Track ${i + 1}`),
      status: 'needs-review',
      warnings: [`Recognized from ${pages} page(s)`, ...warnings],
    };
}
