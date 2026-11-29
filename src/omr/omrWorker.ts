/// <reference lib="webworker" />
/**
 * On-device OCR worker: runs homr's Python code in Pyodide, with its ONNX models
 * executed by onnxruntime-web. Python calls the models synchronously through
 * src/omr/py/ort_shim.py, which relies on JSPI (WebAssembly.Suspending; Chrome/Edge 137+).
 *
 * Nothing is loaded until the first message arrives (i.e. until OCR is actually used).
 */
import * as ort from 'onnxruntime-web/wasm';
import { MODEL_CACHE, RUNTIME_CACHE, type OcrProgress, type OmrManifest } from './protocol';

import type { FsDirHandle } from '../storage/fsAccess';

/** Tuning/diagnostic options (defaults are the recommended settings). */
export interface OcrOpts {
  lazy?: boolean; // keep model outputs (KV cache) on the JS side
  threads?: number; // override onnxruntime thread count
  lyrics?: boolean; // read lyrics under the staves (default on; needs the RapidOCR models)
}

type InMsg =
  | { type: 'prepare'; base: string; folder: FsDirHandle | null; opts?: OcrOpts }
  | {
      type: 'recognize';
      base: string;
      folder: FsDirHandle | null;
      opts?: OcrOpts;
      id: number;
      pages: { name: string; data: ArrayBuffer }[];
    };
let opts: OcrOpts = {};

/** If the user chose a storage folder, the big model files live there (ocr-engine/models/). */
let folder: FsDirHandle | null = null;

async function folderFile(path: string): Promise<File | null> {
  if (!folder) return null;
  try {
    let d = await folder.getDirectoryHandle('ocr-engine');
    const parts = path.split('/');
    const name = parts.pop()!;
    for (const p of parts) d = await d.getDirectoryHandle(p);
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

async function writeFolderFile(path: string, buf: ArrayBuffer): Promise<boolean> {
  if (!folder) return false;
  try {
    let d = await folder.getDirectoryHandle('ocr-engine', { create: true });
    const parts = path.split('/');
    const name = parts.pop()!;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(buf);
    await w.close();
    return true;
  } catch {
    return false;
  }
}

declare const self: DedicatedWorkerGlobalScope & {
  omrBridge: unknown;
  omrPage: (page: number, pages: number, detail?: string) => void;
};

interface PyodideLike {
  loadPackage(names: string[]): Promise<void>;
  unpackArchive(buf: ArrayBuffer, format: string, opts?: { extractDir?: string }): void;
  FS: { mkdirTree(p: string): void; writeFile(p: string, d: string | Uint8Array): void; unlink(p: string): void };
  globals: { set(k: string, v: unknown): void; get(k: string): { toJs(): unknown; destroy?(): void } };
  runPythonAsync(code: string): Promise<unknown>;
  toPy(v: unknown): unknown;
}

const post = (m: unknown) => self.postMessage(m);
const progress = (p: OcrProgress) => post({ type: 'progress', progress: p });

// Page/staff progress reported from Python (driver.py) and from the model bridge.
let curPage = 0;
let curPages = 0;
let staff = 0;
self.omrPage = (page: number, pages: number, detail?: string) => {
  curPage = page;
  curPages = pages;
  staff = 0;
  progress({ stage: 'page', page, pages, detail: detail ?? 'Finding staves and notes' });
};

const TA = { float32: Float32Array, float16: Uint16Array, int64: BigInt64Array, int32: Int32Array, bool: Uint8Array } as const;
type DT = keyof typeof TA;

const sessions = new Map<string, ort.InferenceSession>();
/** Custom model metadata (e.g. RapidOCR's character list), which onnxruntime-web doesn't expose. */
const modelMeta = new Map<string, Record<string, string>>();

/** Per-model timing (ms) for diagnostics: ORT compute vs. data conversion in JS and Python. */
type Stat = { calls: number; ortMs: number; jsMs: number; pyMs: number };
let stats: Record<string, Stat> = {};
const stat = (key: string) => (stats[key] ??= { calls: 0, ortMs: 0, jsMs: 0, pyMs: 0 });
const shortKey = (key: string) => key.split('_')[0];
/** Tensors kept on the JS side, referenced from Python by id (avoids copying the KV cache every step). */
const refs = new Map<number, ort.Tensor>();
let nextRef = 1;
const fileBuffers = new Map<string, ArrayBuffer>();
let ready: Promise<PyodideLike> | null = null;

async function readBody(res: Response, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  if (!res.body) {
    const b = await res.arrayBuffer();
    onBytes(b.byteLength);
    return b;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    onBytes(value.byteLength);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out.buffer;
}

/**
 * Get an OCR file from our caches, or download it (with progress) and cache it.
 * Models live in MODEL_CACHE, everything else in RUNTIME_CACHE (the same cache the
 * service worker serves /omr/ from), so later loads by Pyodide hit the cache.
 */
async function getFile(base: string, path: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const url = `${base}omr/${path}`;
  const isModel = path.startsWith('models/');
  if (isModel && folder) {
    const f = await folderFile(path);
    if (f && f.size > 0) {
      const buf = await f.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
  }
  const cache = await caches.open(isModel ? MODEL_CACHE : RUNTIME_CACHE).catch(() => null);
  const hit = await cache?.match(url, { ignoreVary: true }); // the service worker may have cached it with "Vary: Origin"
  if (hit) {
    const buf = await hit.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${path}`);
  const buf = await readBody(res, onBytes);
  if (isModel && (await writeFolderFile(path, buf))) return buf; // stored in the user's folder instead of the cache
  await cache
    ?.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/octet-stream' } }))
    .catch(() => {});
  return buf;
}

function setupBridge() {
  self.omrBridge = {
    lazy: () => opts.lazy !== false,
    async load(key: string) {
      let s = sessions.get(key);
      if (!s) {
        const buf = fileBuffers.get(`models/${key}`);
        if (!buf) throw new Error(`Model not loaded: ${key}`);
        s = await ort.InferenceSession.create(buf, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
          // int8-weight models: keep fp32 compute (folding DequantizeLinear), never slow int8 kernels
          extra: { session: { disable_quant_qdq: '1' } },
        });
        fileBuffers.delete(`models/${key}`); // the session has its own copy
        sessions.set(key, s);
      }
      return { inputs: s.inputNames, outputs: s.outputNames, meta: modelMeta.get(key) ?? {} };
    },
    /** Python-side conversion time, reported by ort_shim.py. */
    pyTime(key: string, ms: number) {
      stat(shortKey(key)).pyMs += ms;
    },
    async run(
      key: string,
      feeds: Record<string, { type: DT; dims: number[]; data: Uint8Array } | { ref: number }>,
      outputNames: string[],
      lazy: boolean,
    ) {
      const t0 = performance.now();
      if (key.startsWith('encoder')) {
        staff++;
        progress({ stage: 'page', page: curPage, pages: curPages, detail: `Reading staff ${staff}` });
      }
      const s = sessions.get(key)!;
      const f: Record<string, ort.Tensor> = {};
      for (const [name, t] of Object.entries(feeds)) {
        if ('ref' in t) {
          f[name] = refs.get(t.ref)!; // tensor kept on the JS side (e.g. decoder KV cache)
          continue;
        }
        const u8 = t.data.slice(); // own, aligned buffer
        const C = TA[t.type];
        f[name] = new ort.Tensor(t.type, new C(u8.buffer, 0, u8.byteLength / C.BYTES_PER_ELEMENT) as never, t.dims);
      }
      const t1 = performance.now();
      const r = await s.run(f, outputNames);
      const t2 = performance.now();
      const out: Record<string, { type: string; dims: readonly number[]; data?: Uint8Array; ref?: number }> = {};
      for (const n of outputNames) {
        if (lazy) {
          const id = nextRef++;
          refs.set(id, r[n]);
          out[n] = { type: r[n].type, dims: r[n].dims, ref: id };
        } else {
          const d = r[n].data as ArrayBufferView;
          out[n] = { type: r[n].type, dims: r[n].dims, data: new Uint8Array(d.buffer, d.byteOffset, d.byteLength) };
        }
      }
      const st = stat(shortKey(key));
      st.calls++;
      st.ortMs += t2 - t1;
      st.jsMs += t1 - t0 + (performance.now() - t2);
      return out;
    },
    /** Lazy outputs: Python fetches the data only when it actually reads a tensor. */
    get(ref: number) {
      const t = refs.get(ref)!;
      const d = t.data as ArrayBufferView;
      return { type: t.type, dims: t.dims, data: new Uint8Array(d.buffer, d.byteOffset, d.byteLength) };
    },
    release(ref: number) {
      refs.delete(ref);
    },
  };
}

async function init(base: string): Promise<PyodideLike> {
  if (typeof (WebAssembly as unknown as { Suspending?: unknown }).Suspending !== 'function')
    throw new Error('This browser cannot run on-device OCR (needs Chrome or Edge 137+).');
  // Threads need cross-origin isolation (added by our service worker); never more threads than cores.
  ort.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.max(1, opts.threads ?? Math.min(4, navigator.hardwareConcurrency || 1))
    : 1;
  console.info(`[ocr] crossOriginIsolated=${self.crossOriginIsolated}, threads=${ort.env.wasm.numThreads}`);
  setupBridge();

  // 1. Download (or read from cache) every file, with byte-level progress.
  const manifest: OmrManifest = await (await fetch(`${base}omr/manifest.json`, { cache: 'no-store' })).json();
  const total = manifest.totalBytes;
  let loaded = 0;
  let lastPost = 0;
  const onBytes = (n: number) => {
    loaded += n;
    const now = performance.now();
    if (now - lastPost > 150 || loaded >= total) {
      lastPost = now;
      progress({ stage: 'download', loaded, total });
    }
  };
  progress({ stage: 'download', loaded: 0, total });
  for (const f of manifest.files) {
    const buf = await getFile(base, f.path, onBytes);
    if (f.path.startsWith('models/') || f.path.endsWith('.zip') || f.path.endsWith('.py')) fileBuffers.set(f.path, buf);
  }
  await pruneOldModels(manifest);
  for (const m of manifest.models) if (m.meta) modelMeta.set(m.file, m.meta);
  const A = manifest.assets ?? '';
  await pruneOldAssets(A);

  // 2. Start Python + load packages (from cache now) + homr.
  progress({ stage: 'start', detail: 'Starting Python' });
  const { loadPyodide } = await import(/* @vite-ignore */ `${base}omr/${A}pyodide/pyodide.mjs`);
  const py: PyodideLike = await loadPyodide({ indexURL: `${base}omr/${A}pyodide/` });
  progress({ stage: 'start', detail: 'Loading image libraries' });
  await py.loadPackage([
    ...(manifest.wheels ?? ['numpy', 'opencv-python', 'pillow', 'typing-extensions']),
    ...(manifest.extraWheels ?? []).map((w) => `${base}omr/${A}pyodide/${w}`),
  ]);
  progress({ stage: 'start', detail: 'Loading OCR code' });
  py.unpackArchive(fileBuffers.get(`${A}homr.zip`)!, 'zip', { extractDir: '/lib/py' });
  if (fileBuffers.has(`${A}rapidocr.zip`)) py.unpackArchive(fileBuffers.get(`${A}rapidocr.zip`)!, 'zip', { extractDir: '/lib/py' });
  py.FS.mkdirTree('/lib/py/onnxruntime');
  py.FS.writeFile('/lib/py/onnxruntime/__init__.py', new TextDecoder().decode(fileBuffers.get(`${A}ort_shim.py`)!));
  // Our other Python modules (driver.py, staff_systems.py, …) go to /lib/py.
  for (const [k, buf] of [...fileBuffers]) {
    if (k.startsWith(A) && k.endsWith('.py') && k !== `${A}ort_shim.py`) {
      py.FS.writeFile(`/lib/py/${k.slice(A.length)}`, new TextDecoder().decode(buf));
      fileBuffers.delete(k);
    }
  }
  for (const k of ['homr.zip', 'rapidocr.zip', 'ort_shim.py']) fileBuffers.delete(A + k);
  // Modules homr imports but does not need in the browser (PDF rendering, downloads; RapidOCR if not shipped).
  const stubs = ['pypdfium2', 'requests', ...(manifest.titleDetection ? [] : ['rapidocr'])];
  for (const m of stubs) {
    py.FS.mkdirTree(`/lib/py/${m}`);
    py.FS.writeFile(`/lib/py/${m}/__init__.py`, 'class RapidOCR:\n    pass\n');
  }
  // Empty placeholders: homr/RapidOCR check the model files exist; real bytes come through the bridge.
  for (const m of manifest.models) {
    const dir = `/lib/py/${m.pkg ?? `homr/${m.dir}`}`;
    py.FS.mkdirTree(dir);
    py.FS.writeFile(`${dir}/${m.file}`, '');
  }
  await py.runPythonAsync(
    `import sys; sys.path.insert(0, "/lib/py"); import driver; driver.TITLE_DETECTION = ${manifest.titleDetection ? 'True' : 'False'}`,
  );
  progress({ stage: 'ready' });
  return py;
}

/** Drop cached files of older engine versions (omr/v-<old>/…). */
async function pruneOldAssets(current: string) {
  if (!current) return;
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    for (const req of await cache.keys())
      if (/\/omr\/v-[0-9a-f]+\//.test(req.url) && !req.url.includes(`/omr/${current}`)) await cache.delete(req);
      else if (!/\/omr\/v-/.test(req.url)) await cache.delete(req); // unversioned files from before versioning
  } catch {
    /* ignore */
  }
}

async function pruneOldModels(manifest: OmrManifest) {
  try {
    const cache = await caches.open(MODEL_CACHE);
    for (const req of await cache.keys())
      if (!manifest.models.some((m) => req.url.endsWith(m.file))) await cache.delete(req);
  } catch {
    /* ignore */
  }
}

// With cross-origin isolation, onnxruntime starts helper threads by loading this same script
// again (named "em-pthread…"). Those must be left to onnxruntime's own message handling.
const isOrtThread = self.name?.startsWith('em-pthread');

if (!isOrtThread) self.onmessage = async (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  folder = msg.folder ?? null;
  opts = msg.opts ?? {};
  try {
    ready ??= init(msg.base);
    const py = await ready.catch((e) => {
      ready = null; // allow a retry, e.g. after a network error
      throw e;
    });
    if (msg.type === 'prepare') return post({ type: 'prepared' });

    const paths: string[] = [];
    msg.pages.forEach((p, i) => {
      const path = `/tmp/page-${msg.id}-${i + 1}${p.name.slice(p.name.lastIndexOf('.'))}`;
      py.FS.writeFile(path, new Uint8Array(p.data));
      paths.push(path);
    });
    py.globals.set('omr_paths', py.toPy(paths));
    stats = {};
    const tStart = performance.now();
    await py.runPythonAsync(`driver.LYRICS = ${opts.lyrics === false ? 'False' : 'True'}`);
    await py.runPythonAsync('omr_result = driver.recognize(list(omr_paths))');
    const totalMs = performance.now() - tStart;
    const res = py.globals.get('omr_result');
    const [xml, skipped] = res.toJs() as [string, number[]];
    res.destroy?.();
    for (const p of paths) py.FS.unlink(p);
    refs.clear();
    post({
      type: 'done',
      id: msg.id,
      xml,
      skipped: Array.from(skipped),
      diagnostics: { totalMs, stats, threads: ort.env.wasm.numThreads, isolated: self.crossOriginIsolated, lazy: opts.lazy !== false },
    });
  } catch (e) {
    post({ type: 'error', id: (msg as { id?: number }).id, message: (e as Error).message ?? String(e) });
  }
};
