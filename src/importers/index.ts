import { musicXmlImporter } from './musicxml';
import type { Importer } from './types';

// Order matters: first importer that accepts a file wins.
// Later: add an OMR importer for .pdf/.png/.jpg here.
export const importers: Importer[] = [musicXmlImporter];

export const acceptedExtensions = importers.flatMap((i) => i.extensions);

export function findImporter(file: File): Importer | undefined {
  return importers.find((i) => i.accepts(file));
}

export type { Importer, ImportResult } from './types';
