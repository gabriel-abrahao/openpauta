import * as alphaTab from '@coderline/alphatab';
import type { Importer, ImportResult } from './types';

const EXTENSIONS = ['.musicxml', '.xml', '.mxl'];

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

function stripExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/**
 * Handles plain (.musicxml/.xml) and compressed (.mxl) MusicXML.
 * alphaTab reads both natively, so we parse once here to validate the file
 * and pull out metadata for the library.
 */
export const musicXmlImporter: Importer = {
  id: 'musicxml',
  extensions: EXTENSIONS,
  accepts(file) {
    return EXTENSIONS.includes(ext(file.name));
  },
  async import(file): Promise<ImportResult> {
    const data = await file.arrayBuffer();
    let score: alphaTab.model.Score;
    try {
      score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(data), new alphaTab.Settings());
    } catch (e) {
      throw new Error(`Could not read "${file.name}" as MusicXML: ${(e as Error).message ?? e}`);
    }
    // alphaTab returns text with non-breaking spaces; store normal spaces so search works.
    const clean = (s?: string) => s?.replace(/\u00a0/g, ' ').trim();
    const tracks = score.tracks.map((t, i) => clean(t.name) || `Track ${i + 1}`);
    const composer = [score.artist, score.music].map(clean).find(Boolean);
    return {
      data,
      title: clean(score.title) || stripExt(file.name),
      composer,
      tracks,
      status: 'ok',
    };
  },
};
