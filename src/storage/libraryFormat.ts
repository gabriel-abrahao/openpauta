/**
 * Portable library layout, shared by the folder mirror and backup files:
 *
 *   library.json                       metadata, settings per score
 *   scores/<Title> [abcd1234].<ext>    the original file (MusicXML, PDF, image…)
 *   scores/<Title> [abcd1234].musicxml recognized MusicXML (only for OCR imports)
 */
import type { ScoreRecord } from '../library/db';

export const LIBRARY_FORMAT = 'sheet-music-player-library';

export interface LibraryEntry extends Omit<ScoreRecord, 'source' | 'data'> {
  sourceFile: string;
  dataFile?: string; // only when different from sourceFile
}
export interface LibraryJson {
  format: typeof LIBRARY_FORMAT;
  version: 1;
  savedAt: number;
  scores: LibraryEntry[];
}

const MUSICXML_EXT = ['.musicxml', '.xml', '.mxl'];

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

function safe(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Score';
}

export function filesFor(r: Pick<ScoreRecord, 'id' | 'title' | 'sourceName'>): { sourceFile: string; dataFile?: string } {
  const base = `scores/${safe(r.title)} [${r.id.slice(0, 8)}]`;
  const e = ext(r.sourceName) || '.bin';
  return MUSICXML_EXT.includes(e) ? { sourceFile: base + e } : { sourceFile: base + e, dataFile: `${base}.musicxml` };
}

export function toEntry(r: ScoreRecord): LibraryEntry {
  const { source: _s, data: _d, ...meta } = r;
  return { ...meta, ...filesFor(r) };
}

export function toJson(records: ScoreRecord[]): LibraryJson {
  return { format: LIBRARY_FORMAT, version: 1, savedAt: Date.now(), scores: records.map(toEntry) };
}

export function parseJson(text: string): LibraryJson | null {
  try {
    const j = JSON.parse(text) as LibraryJson;
    return j && j.format === LIBRARY_FORMAT && Array.isArray(j.scores) ? j : null;
  } catch {
    return null;
  }
}

/** Rebuild a ScoreRecord from an entry plus its file bytes. */
export function fromEntry(e: LibraryEntry, source: Blob, data: ArrayBuffer): ScoreRecord {
  const { sourceFile: _a, dataFile: _b, ...meta } = e;
  return { ...meta, source, data } as ScoreRecord;
}
