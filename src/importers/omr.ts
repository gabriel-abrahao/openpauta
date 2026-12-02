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
import { enableNotifications, notificationsSupported, startBackgroundSupport } from '../omr/background';
import type { OcrProgress } from '../omr/protocol';
import { h } from '../ui/dom';
import { autoSplitVocalStaves } from '../score/splitVoices';
import { padAnacrusis } from '../score/anacrusis';

/** Panel footer: background behaviour + opt-in "notify me" (needs a click for the permission). */
function backgroundNote(): HTMLElement {
  const note = h(
    'div',
    { class: 'ocr-bg faint' },
    'The screen stays on while reading. If you switch apps, Android may pause it; it continues when you return (or offers to resume).',
  );
  if (notificationsSupported()) {
    if (Notification.permission === 'granted') note.append(h('div', {}, '🔔 Progress is shown in a notification; you will be notified when it is done.'));
    else if (Notification.permission === 'default') {
      const b = h('button', { class: 'link-btn' }, '🔔 Notify me when done');
      b.addEventListener('click', async () => {
        b.replaceWith(h('span', {}, (await enableNotifications()) ? '🔔 You will be notified.' : 'Notifications were not allowed.'));
      });
      note.append(h('div', {}, b));
    }
  }
  return note;
}

function progressText(p: OcrProgress): string {
  switch (p.stage) {
    case 'download':
      return `Downloading OCR ${Math.round((p.loaded / Math.max(1, p.total)) * 100)}%`;
    case 'start':
    case 'ready':
      return 'Starting OCR';
    case 'page':
      return `Reading page ${p.page}/${p.pages}`;
    default:
      return 'Reading sheet music';
  }
}
import { isPagesBundle, readPagesBundle, type PagesMeta } from '../omr/pages';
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
    return EXTENSIONS.includes(ext(file.name)) || isPagesBundle(file);
  },
  async import(file): Promise<ImportResult> {
    const base = await resolveOmrServer();
    return base ? importViaServer(file, base) : importLocally(file);
  },
};

async function pageCount(file: File): Promise<number> {
  if (isPagesBundle(file)) return (await readPagesBundle(file)).pages.length;
  return /\.pdf$/i.test(file.name) ? countPdfPages(file).catch(() => 1) : 1;
}

async function bundleMeta(file: File): Promise<PagesMeta | undefined> {
  return isPagesBundle(file) ? (await readPagesBundle(file)).meta : undefined;
}

const label = (file: File, meta?: PagesMeta) => (meta ? `${meta.pages.length} pages of "${meta.title}"` : `"${file.name}"`);

async function importViaServer(file: File, base: string): Promise<ImportResult> {
  const pages = await pageCount(file);
  const meta = await bundleMeta(file);
  const ctrl = new AbortController();
  const panel = new OcrPanel(`Reading ${label(file, meta)} on the OCR server`, {
    downloadBytes: 0,
    pages,
    secPerPage: 15,
    serverMode: true,
    onCancel: () => ctrl.abort(),
    extra: backgroundNote(),
  });
  const bg = await startBackgroundSupport(file, label(file, meta), () => ctrl.abort());
  panel.onSummary = (t) => bg.status(t);
  bg.progress('Reading sheet music');
  let outcome: 'done' | 'failed' | 'cancelled' = 'failed';
  let message = '';
  try {
    let res: Response;
    try {
      res = await fetch(new URL('/omr', base), {
        method: 'POST',
        headers: {
          'X-Filename': file.name,
          'Content-Type': 'application/octet-stream',
          // Only sent when switched off: servers from before lyrics support don't allow the header (CORS).
          ...(getSettings().ocrLyrics === false ? { 'X-Lyrics': '0' } : {}),
        },
        body: file,
        signal: ctrl.signal,
      });
    } catch {
      throw new Error(ctrl.signal.aborted ? 'OCR cancelled' : `Could not reach the OCR server at ${base}`);
    }
    const j = (await res.json().catch(() => ({}))) as { musicxml?: string; warnings?: string[]; pages?: number; error?: string };
    if (!res.ok || !j.musicxml) throw new Error(`OCR failed: ${j.error ?? res.statusText}`);
    const result = toResult(file, j.musicxml, j.pages ?? pages, j.warnings ?? [], meta);
    outcome = 'done';
    message = `"${result.title}" was added to your library.`;
    return result;
  } catch (e) {
    message = (e as Error).message;
    if (message === 'OCR cancelled') outcome = 'cancelled';
    throw e;
  } finally {
    panel.close();
    await bg.finish(outcome, message);
  }
}

async function importLocally(file: File): Promise<ImportResult> {
  if (!canRunLocalOcr())
    throw new Error('On-device OCR needs Chrome or Edge (version 137+). Alternatively set an OCR server in settings (⚙).');
  const status = await getLocalOcrStatus();
  if (!status.available) throw new Error('On-device OCR is not available on this site. Set an OCR server in settings (⚙).');
  const pages = await pageCount(file);
  const meta = await bundleMeta(file);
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
  const panel = new OcrPanel(`Reading ${label(file, meta)}`, {
    downloadBytes: status.missingBytes,
    pages,
    secPerPage: secondsPerPage(),
    onCancel: cancelLocalOcr,
    extra: backgroundNote(),
  });
  const bg = await startBackgroundSupport(file, label(file, meta), cancelLocalOcr);
  panel.onSummary = (t) => bg.status(t);
  let outcome: 'done' | 'failed' | 'cancelled' = 'failed';
  let message = '';
  try {
    const r = await recognizeLocally(file, (p) => {
      panel.update(p);
      bg.progress(progressText(p));
    });
    const warnings = r.skipped.length ? [`No music recognized on page(s) ${r.skipped.join(', ')}`] : [];
    const result = toResult(file, r.xml, r.pages, warnings, meta);
    outcome = 'done';
    message = `"${result.title}" was added to your library.`;
    return result;
  } catch (e) {
    message = (e as Error).message;
    if (message === 'OCR cancelled') outcome = 'cancelled';
    throw e;
  } finally {
    panel.close();
    await bg.finish(outcome, message);
  }
}

function toResult(file: File, rawXml: string, pages: number, warnings: string[], meta?: PagesMeta): ImportResult {
    // Bracketed vocal staves recognized as one part ("Voices") → one track per singer.
    const musicxml = padAnacrusis(autoSplitVocalStaves(rawXml).xml).xml; // pickup bar: rests before the notes
    const data = new TextEncoder().encode(musicxml);
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, new alphaTab.Settings());
    const detected = score.title?.replace(/\u00a0/g, ' ').trim(); // alphaTab uses non-breaking spaces
    const hasDetected = !!detected && detected !== 'Untitled';
    // A title the user typed wins; then the title found on the page; then the file name.
    const title = meta?.titleFromUser ? meta.title : hasDetected ? detected : (meta?.title ?? stripExt(file.name));
    return {
      data: data.buffer as ArrayBuffer,
      title,
      composer: score.artist?.replace(/\u00a0/g, ' ').trim() || undefined,
      tracks: score.tracks.map((t, i) => t.name?.replace(/\u00a0/g, ' ').trim() || `Track ${i + 1}`),
      status: 'needs-review',
      warnings: [
        `Recognized from ${pages} page(s)`,
        ...(/<lyric[\s>]/.test(musicxml) ? ['Lyrics were read by OCR: check spelling and which note each syllable is on'] : []),
        ...warnings,
      ],
    };
}
