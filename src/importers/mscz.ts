import * as alphaTab from '@coderline/alphatab';
import type { Importer, ImportResult } from './types';

/**
 * MuseScore files (.mscz = zipped, .mscx = plain XML), converted to MusicXML with
 * webmscore (MuseScore's own engine compiled to WebAssembly, GPL-3.0). The reader
 * (~18 MB, ~9 MB compressed) is loaded only the first time such a file is imported and
 * then cached by the service worker for offline use (route for /mscz/ in src/sw.ts).
 */
const EXTENSIONS = ['.mscz', '.mscx'];
const BASE = new URL('mscz/', document.baseURI).href;

const ext = (name: string) => (name.lastIndexOf('.') >= 0 ? name.slice(name.lastIndexOf('.')).toLowerCase() : '');
const stripExt = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(0, name.lastIndexOf('.')) : name);

interface WebMscoreScore {
  saveXml(): Promise<string>;
  metadata(): Promise<{ title?: string; composer?: string; parts?: { name: string }[] }>;
  destroy(soft?: boolean): void;
}
interface WebMscoreStatic {
  ready: Promise<void>;
  load(format: 'mscz' | 'mscx', data: Uint8Array): Promise<WebMscoreScore>;
}

let readerPromise: Promise<WebMscoreStatic> | null = null;

/** True if the MuseScore reader is already in the offline cache (no download needed). */
export async function msczReaderCached(): Promise<boolean> {
  try {
    return !!(await caches.match(`${BASE}webmscore.lib.wasm`, { ignoreVary: true }));
  } catch {
    return false;
  }
}

async function loadReader(): Promise<WebMscoreStatic> {
  readerPromise ??= (async () => {
    const mod = await import(/* @vite-ignore */ `${BASE}webmscore.mjs`);
    const W = (mod.default ?? mod) as WebMscoreStatic;
    await W.ready;
    return W;
  })().catch((e) => {
    readerPromise = null; // allow a retry, e.g. after a network error
    throw e;
  });
  return readerPromise;
}

const text = (doc: Document, sel: string) => doc.querySelector(sel)?.textContent?.replace(/ /g, ' ').trim() || undefined;

export const msczImporter: Importer = {
  id: 'mscz',
  extensions: EXTENSIONS,
  accepts(file) {
    return EXTENSIONS.includes(ext(file.name));
  },
  async import(file, onProgress): Promise<ImportResult> {
    const cached = await msczReaderCached();
    onProgress?.(cached ? 'Opening MuseScore file…' : 'Loading the MuseScore file reader (first time only, about 9 MB)…');
    let reader: WebMscoreStatic;
    try {
      reader = await loadReader();
    } catch (e) {
      throw new Error(
        navigator.onLine
          ? `Could not load the MuseScore file reader: ${(e as Error).message ?? e}`
          : 'The MuseScore file reader has not been downloaded yet. Connect to the internet once and try again.',
      );
    }
    onProgress?.('Converting MuseScore file…');
    let xml: string;
    try {
      const score = await reader.load(ext(file.name) === '.mscx' ? 'mscx' : 'mscz', new Uint8Array(await file.arrayBuffer()));
      try {
        xml = await score.saveXml();
      } finally {
        score.destroy();
      }
    } catch (e) {
      throw new Error(
        `Could not read "${file.name}" as a MuseScore file (${(e as Error).message ?? e}). ` +
          'If it was made with a very new MuseScore version, export it as MusicXML in MuseScore and import that instead.',
      );
    }

    const data = new TextEncoder().encode(xml);
    let score: alphaTab.model.Score;
    try {
      score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, new alphaTab.Settings());
    } catch (e) {
      throw new Error(`The converted score could not be opened: ${(e as Error).message ?? e}`);
    }
    // Song cycles: MuseScore stores the cycle as work title and the song as movement title.
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const work = text(doc, 'work > work-title');
    const movement = text(doc, 'movement-title');
    const title = movement && work && movement !== work ? `${movement} (${work})` : movement || work || stripExt(file.name);
    const clean = (s?: string) => s?.replace(/ /g, ' ').trim();
    const composer = text(doc, 'identification > creator[type="composer"]') || [score.artist, score.music].map(clean).find(Boolean);
    const tracks = score.tracks.map((t, i) => clean(t.name) || `Track ${i + 1}`);
    return { data: data.buffer as ArrayBuffer, title, composer, tracks, status: 'ok' };
  },
};
