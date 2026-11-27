import './style.css';
import { renderLibrary } from './ui/libraryView';
import { renderScore } from './ui/scoreView';
import { requestPersistentStorage } from './storage/persistence';
import { syncFolder } from './storage/folder';
import { setupPwa } from './pwa';

const root = document.getElementById('app')!;
let cleanup: (() => void) | null = null;

// Hash routing works on any static host (GitHub Pages, sub-paths) with no server config.
function route() {
  cleanup?.();
  cleanup = null;
  const m = location.hash.match(/^#\/score\/(.+)$/);
  cleanup = m ? renderScore(root, decodeURIComponent(m[1])) : renderLibrary(root);
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();
// Keep the library and OCR engine safe from automatic cleanup (decided by the browser).
void requestPersistentStorage();
// If a storage folder is connected (and still permitted), merge it with the browser copy.
void syncFolder().then((r) => r.restored && window.dispatchEvent(new Event('library-changed'))).catch(() => {});
setupPwa();
