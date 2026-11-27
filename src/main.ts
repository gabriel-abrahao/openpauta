import './style.css';
import { renderLibrary } from './ui/libraryView';
import { renderScore } from './ui/scoreView';
import { requestPersistence } from './library/library';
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
void requestPersistence();
setupPwa();
