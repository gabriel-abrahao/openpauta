import './style.css';
import { renderLibrary } from './ui/libraryView';
import { renderScore } from './ui/scoreView';
import { requestPersistentStorage } from './storage/persistence';
import { syncFolder } from './storage/folder';
import { setupPwa } from './pwa';
import { piano } from './ui/piano';
import { clearStaleProgressNotification } from './omr/background';

const root = document.getElementById('app')!;
let cleanup: (() => void) | null = null;

// Hash routing works on any static host (GitHub Pages, sub-paths) with no server config.
function route() {
  cleanup?.();
  cleanup = null;
  const m = location.hash.match(/^#\/score\/(.+)$/);
  if (/^#\/train(?:[/?]|$)/.test(location.hash)) {
    // Training area: lazy chunk (sheet/ear code, alphaTab sound and sheet) loaded only when opened.
    let dead = false;
    let inner: (() => void) | null = null;
    void import('./ui/ear/trainingApp').then((mod) => {
      if (!dead) inner = mod.mountTraining(root);
    });
    cleanup = () => {
      dead = true;
      inner?.();
    };
  } else cleanup = m ? renderScore(root, decodeURIComponent(m[1])) : renderLibrary(root);
  window.scrollTo(0, 0);
}

// Ear trainer development harness (loaded only for #/ear-dev…): modules drop files in src/ear/dev/ to expose test hooks.
if (location.hash.startsWith('#/ear-dev')) void import('./ear/dev');

// Sheet trainer dev page (#/sheet-dev): a self-contained overlay with test hooks.
if (location.hash.startsWith('#/sheet-dev')) void import('./sheettrainer/dev');

// The keyboard lives outside the views, so it stays open when switching screens.
piano.mount();
window.addEventListener('hashchange', route);
route();
// Keep the library and OCR engine safe from automatic cleanup (decided by the browser).
void requestPersistentStorage();
// If a storage folder is connected (and still permitted), merge it with the browser copy.
void syncFolder().then((r) => r.restored && window.dispatchEvent(new Event('library-changed'))).catch(() => {});
setupPwa();
// An OCR progress notification left over from a killed session is stale (the library offers to resume).
clearStaleProgressNotification();
