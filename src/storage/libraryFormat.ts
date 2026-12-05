/**
 * Portable library layout, shared by the folder mirror and backup files:
 *
 *   library.json                       metadata, settings per score
 *   scores/<Title> [abcd1234].<ext>    the original file (MusicXML, PDF, image…)
 *   scores/<Title> [abcd1234].musicxml recognized MusicXML (only for OCR imports)
 *   scores/<Title> [abcd1234].edited.musicxml   edited MusicXML (e.g. voices split) of a MusicXML import
 *   scores/<Title> [abcd1234].original.<ext>    the score before editing (for "Undo")
 */
import type { Collection, ScoreRecord } from '../library/db';
import type { EarBackup } from '../ear/progress';

export const LIBRARY_FORMAT = 'sheet-music-player-library';

export interface LibraryEntry extends Omit<ScoreRecord, 'source' | 'data' | 'originalData'> {
  sourceFile: string;
  dataFile?: string; // only when different from sourceFile
  originalFile?: string; // only for edited scores
}
export interface LibraryJson {
  format: typeof LIBRARY_FORMAT;
  version: 1;
  savedAt: number;
  scores: LibraryEntry[];
  /** Collections (setlists) with their ordered song ids; absent in libraries saved before collections existed. */
  collections?: Collection[];
  /** Ear trainer settings, progress and custom selections (see src/ear/progress.ts); absent in older libraries. */
  ear?: EarBackup;
}

const MUSICXML_EXT = ['.musicxml', '.xml', '.mxl'];

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

function safe(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Score';
}

export function filesFor(r: Pick<ScoreRecord, 'id' | 'title' | 'sourceName'> & { originalData?: unknown }): {
  sourceFile: string;
  dataFile?: string;
  originalFile?: string;
} {
  const base = `scores/${safe(r.title)} [${r.id.slice(0, 8)}]`;
  const e = ext(r.sourceName) || '.bin';
  const isXml = MUSICXML_EXT.includes(e);
  if (!r.originalData) return isXml ? { sourceFile: base + e } : { sourceFile: base + e, dataFile: `${base}.musicxml` };
  // Edited: the edited score is stored next to the source, plus the pre-edit version for "Undo".
  return {
    sourceFile: base + e,
    dataFile: isXml ? `${base}.edited.musicxml` : `${base}.musicxml`,
    originalFile: `${base}.original${isXml ? e : '.musicxml'}`,
  };
}

export function toEntry(r: ScoreRecord): LibraryEntry {
  const { source: _s, data: _d, originalData: _o, ...meta } = r;
  return { ...meta, ...filesFor(r) };
}

export function toJson(records: ScoreRecord[], collections: Collection[] = [], ear?: EarBackup): LibraryJson {
  return { format: LIBRARY_FORMAT, version: 1, savedAt: Date.now(), scores: records.map(toEntry), collections, ...(ear ? { ear } : {}) };
}

export function parseJson(text: string): LibraryJson | null {
  try {
    const j = JSON.parse(text) as LibraryJson;
    if (!j || j.format !== LIBRARY_FORMAT || !Array.isArray(j.scores)) return null;
    if (!Array.isArray(j.collections)) j.collections = []; // old backups / folders
    j.collections = j.collections.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.songIds));
    return j;
  } catch {
    return null;
  }
}

/** Rebuild a ScoreRecord from an entry plus its file bytes. */
export function fromEntry(e: LibraryEntry, source: Blob, data: ArrayBuffer, originalData?: ArrayBuffer): ScoreRecord {
  const { sourceFile: _a, dataFile: _b, originalFile: _c, ...meta } = e;
  return { ...meta, source, data, ...(originalData ? { originalData } : {}) } as ScoreRecord;
}
