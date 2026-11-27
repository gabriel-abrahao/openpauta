/** Main-thread side of on-device OCR: PDF/image → page PNGs → worker → MusicXML. */
import { MODEL_CACHE, RUNTIME_CACHE, type OcrProgress, type OmrManifest } from './protocol';
import { grantedFolder } from '../storage/folder';
import { readFile } from '../storage/fsAccess';

export type { OcrProgress } from './protocol';
export type ProgressFn = (p: OcrProgress) => void;

const BASE = new URL('./', document.baseURI).href;

/** Optional tuning/diagnostic overrides, e.g. localStorage['smp.ocrOpts'] = '{"threads":2,"lazy":false}'. */
function ocrOpts(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem('smp.ocrOpts') ?? '{}');
  } catch {
    return {};
  }
}
const SEC_PER_PAGE_KEY = 'smp.ocrSecPerPage';
const DEFAULT_SEC_PER_PAGE = 90; // measured ~60–95 s/page on a 2-core laptop; refined after each run

let worker: Worker | null = null;

export interface OcrDiagnostics {
  totalMs: number;
  threads: number;
  isolated: boolean;
  lazy: boolean;
  stats: Record<string, { calls: number; ortMs: number; jsMs: number; pyMs: number }>;
}
let lastDiagnostics: OcrDiagnostics | null = null;
/** Timing breakdown of the most recent recognition (for the speed test / bug reports). */
export const getLastOcrDiagnostics = () => lastDiagnostics;
let engineReady = false;
let nextId = 1;
let listener: ProgressFn | null = null;
type Waiter = { resolve: (v: { xml: string; skipped: number[] } | void) => void; reject: (e: Error) => void };
const pending = new Map<number, Waiter>();
let prepareWaiters: Waiter[] = [];

/** On-device OCR needs JSPI (Chrome/Edge 137+, incl. Android). */
export function canRunLocalOcr(): boolean {
  return typeof (WebAssembly as unknown as { Suspending?: unknown }).Suspending === 'function';
}

export function secondsPerPage(): number {
  const v = Number(localStorage.getItem(SEC_PER_PAGE_KEY));
  return v > 0 ? v : DEFAULT_SEC_PER_PAGE;
}
export function hasMeasuredSpeed(): boolean {
  return Number(localStorage.getItem(SEC_PER_PAGE_KEY)) > 0;
}
function recordPageTime(sec: number) {
  const prev = Number(localStorage.getItem(SEC_PER_PAGE_KEY));
  const next = prev > 0 ? prev * 0.5 + sec * 0.5 : sec;
  try {
    localStorage.setItem(SEC_PER_PAGE_KEY, String(Math.round(next)));
  } catch {
    /* ignore */
  }
}

let manifestPromise: Promise<OmrManifest | null> | null = null;
function getManifest(): Promise<OmrManifest | null> {
  manifestPromise ??= fetch(`${BASE}omr/manifest.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<OmrManifest>) : null))
    .catch(() => null);
  return manifestPromise;
}

export interface LocalOcrStatus {
  supported: boolean;
  available: boolean; // engine files exist on this site
  totalBytes: number;
  missingBytes: number; // still to download
  engineRunning: boolean; // loaded in memory right now
}

/** What still has to be downloaded before OCR can run (checks the browser caches). */
export async function getLocalOcrStatus(): Promise<LocalOcrStatus> {
  const supported = canRunLocalOcr();
  const m = await getManifest();
  if (!m) return { supported, available: false, totalBytes: 0, missingBytes: 0, engineRunning: engineReady };
  let missing = 0;
  try {
    const [mc, rc] = await Promise.all([caches.open(MODEL_CACHE), caches.open(RUNTIME_CACHE)]);
    const dir = await grantedFolder();
    for (const f of m.files) {
      const isModel = f.path.startsWith('models/');
      let hit = !!(await (isModel ? mc : rc).match(`${BASE}omr/${f.path}`, { ignoreVary: true }));
      if (!hit && isModel && dir) hit = ((await readFile(dir, `ocr-engine/${f.path}`))?.size ?? 0) > 0;
      if (!hit) missing += f.bytes;
    }
  } catch {
    missing = m.totalBytes;
  }
  return { supported, available: true, totalBytes: m.totalBytes, missingBytes: missing, engineRunning: engineReady };
}

function failAll(err: Error) {
  pending.forEach((p) => p.reject(err));
  pending.clear();
  prepareWaiters.forEach((w) => w.reject(err));
  prepareWaiters = [];
}

function getWorker(): Worker {
  if (worker) return worker;
  // The worker (and everything it downloads) is only created when OCR is first used.
  worker = new Worker(new URL('./omrWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'progress') {
      if (m.progress.stage === 'ready') engineReady = true;
      listener?.(m.progress);
    } else if (m.type === 'prepared') {
      prepareWaiters.forEach((w) => w.resolve());
      prepareWaiters = [];
    } else if (m.type === 'done') {
      lastDiagnostics = m.diagnostics ?? null;
      (window as unknown as { __ocrDiagnostics?: unknown }).__ocrDiagnostics = lastDiagnostics;
      pending.get(m.id)?.resolve({ xml: m.xml, skipped: m.skipped });
      pending.delete(m.id);
    } else if (m.type === 'error') {
      const err = new Error(m.message);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)!.reject(err);
        pending.delete(m.id);
      } else {
        prepareWaiters.forEach((w) => w.reject(err));
        prepareWaiters = [];
      }
    }
  };
  worker.onerror = (e) => {
    stopWorker();
    failAll(new Error(e.message || 'The OCR engine stopped unexpectedly (possibly out of memory).'));
  };
  return worker;
}

function stopWorker() {
  worker?.terminate();
  worker = null;
  engineReady = false;
}

/** Cancel whatever OCR is running (download, start-up or recognition). Downloaded files stay cached. */
export function cancelLocalOcr(): void {
  stopWorker();
  failAll(new Error('OCR cancelled'));
}

/** Download and start the OCR engine without recognizing anything (e.g. to use it offline later). */
export function prepareLocalOcr(onProgress?: ProgressFn): Promise<void> {
  listener = onProgress ?? null;
  return new Promise<void>((resolve, reject) => {
    prepareWaiters.push({ resolve: () => resolve(), reject });
    void grantedFolder().then((folder) => getWorker().postMessage({ type: 'prepare', base: BASE, folder, opts: ocrOpts() }));
  });
}

/** Remove the downloaded OCR engine from this device. */
export async function deleteLocalOcr(): Promise<void> {
  stopWorker();
  await Promise.all([caches.delete(MODEL_CACHE), caches.delete(RUNTIME_CACHE)]).catch(() => {});
}

async function canvasToPng(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<ArrayBuffer> {
  const blob =
    'convertToBlob' in canvas
      ? await canvas.convertToBlob({ type: 'image/png' })
      : await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
  return blob.arrayBuffer();
}

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist'); // ~1.7 MB, loaded only for PDFs
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  return pdfjs;
}

export async function countPdfPages(file: File): Promise<number> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = doc.numPages;
  await doc.cleanup?.();
  return n;
}

async function pdfToPages(file: File, onProgress?: ProgressFn): Promise<{ name: string; data: ArrayBuffer }[]> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: { name: string; data: ArrayBuffer }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    onProgress?.({ stage: 'prepare', detail: `Reading PDF page ${i} of ${doc.numPages}` });
    const page = await doc.getPage(i);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(300 / 72, 2500 / vp1.width) }); // ~300 dpi, capped for memory
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    pages.push({ name: `page-${i}.png`, data: await canvasToPng(canvas) });
  }
  await doc.cleanup?.();
  return pages;
}

async function imageToPage(file: File): Promise<{ name: string; data: ArrayBuffer }> {
  if (/\.(png|jpe?g)$/i.test(file.name))
    return { name: /\.png$/i.test(file.name) ? 'page.png' : 'page.jpg', data: await file.arrayBuffer() };
  const bmp = await createImageBitmap(file);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  return { name: 'page.png', data: await canvasToPng(c) };
}

export async function recognizeLocally(
  file: File,
  onProgress?: ProgressFn,
): Promise<{ xml: string; pages: number; skipped: number[] }> {
  listener = onProgress ?? null;
  const pages = /\.pdf$/i.test(file.name) ? await pdfToPages(file, onProgress) : [await imageToPage(file)];
  const id = nextId++;
  let recognitionStart = 0;
  listener = (p) => {
    if (p.stage === 'page' && p.page === 1 && !recognitionStart) recognitionStart = performance.now();
    onProgress?.(p);
  };
  const result = (await new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as Waiter['resolve'], reject });
    void grantedFolder().then((folder) =>
      getWorker().postMessage({ type: 'recognize', base: BASE, folder, opts: ocrOpts(), id, pages }, pages.map((p) => p.data)),
    );
  })) as { xml: string; skipped: number[] };
  if (recognitionStart) recordPageTime((performance.now() - recognitionStart) / 1000 / pages.length);
  return { ...result, pages: pages.length };
}
