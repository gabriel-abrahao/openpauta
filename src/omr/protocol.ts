/** Shared types/constants for on-device OCR (main thread <-> worker). */

export const MODEL_CACHE = 'smp-omr-models';
/** Same cache name the service worker uses for /omr/ (see vite.config.ts). */
export const RUNTIME_CACHE = 'smp-omr-runtime';

export interface OmrManifest {
  homr: string;
  pyodide: string;
  files: { path: string; bytes: number }[];
  models: { file: string; dir: string; pkg?: string; bytes: number; meta?: Record<string, string> }[];
  wheels?: string[];
  /** Pure-Python wheels (file names in pyodide/) loaded by URL. */
  extraWheels?: string[];
  titleDetection?: boolean;
  totalBytes: number;
}

export type OcrProgress =
  | { stage: 'prepare'; detail: string } // main thread: reading PDF pages etc.
  | { stage: 'download'; loaded: number; total: number }
  | { stage: 'start'; detail: string }
  | { stage: 'ready' }
  | { stage: 'page'; page: number; pages: number; detail: string };
