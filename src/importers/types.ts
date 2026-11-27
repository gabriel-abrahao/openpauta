import type { ScoreStatus } from '../library/db';

export interface ImportResult {
  /** Bytes alphaTab can load (MusicXML, compressed MusicXML, ...). */
  data: ArrayBuffer;
  title: string;
  composer?: string;
  tracks: string[];
  status: ScoreStatus;
  warnings?: string[];
}

/**
 * An importer turns a user file into something the player can load.
 * New formats (e.g. OMR for PDF/PNG) plug in by adding an importer.
 */
export interface Importer {
  id: string;
  /** File extensions handled, lowercase with dot (used for the file picker). */
  extensions: string[];
  accepts(file: File): boolean;
  import(file: File, onProgress?: (text: string, fraction?: number) => void): Promise<ImportResult>;
}
