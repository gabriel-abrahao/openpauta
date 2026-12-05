import { clearProgress, computeStars, getAllSummaries, getSummary, saveResult, suggestNext } from '../progress';
import * as settings from '../settings';
import { exportLibrary, importLibrary } from '../../storage/backup';
import { openEarOptions } from '../../ui/ear/optionsSheet';
import { openCustomChooser } from '../../ui/ear/customChooser';

/** Test hooks (ear progress, options, chooser). `backup` drives the app's real backup functions with plain byte arrays. */
const backup = {
  async export(): Promise<number[]> {
    return [...new Uint8Array(await (await exportLibrary()).blob.arrayBuffer())];
  },
  async import(bytes: number[]) {
    return importLibrary(new File([new Uint8Array(bytes)], 'test.smplib'));
  },
};
(window.__ear ??= {}).progress = { saveResult, getSummary, getAllSummaries, computeStars, suggestNext, clearProgress, openEarOptions, openCustomChooser, settings, backup };
