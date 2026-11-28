import { musicXmlImporter } from './musicxml';
import { msczImporter } from './mscz';
import { omrImporter } from './omr';
import type { Importer } from './types';

// Order matters: first importer that accepts a file wins.
export const importers: Importer[] = [musicXmlImporter, msczImporter, omrImporter];

export const acceptedExtensions = importers.flatMap((i) => i.extensions);

export function findImporter(file: File): Importer | undefined {
  return importers.find((i) => i.accepts(file));
}

export type { Importer, ImportResult } from './types';
