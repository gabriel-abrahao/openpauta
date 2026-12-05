/**
 * The Training area: routing inside `#/train…` (the whole module is lazy-loaded from main.ts).
 *
 *   #/train                         home (section cards)
 *   #/train/<section>/<level>[?seed=N]   a session; <level> is the level number or 'custom'.
 *
 * A session route only works when the app itself navigated to it: a refresh (or a pasted link) goes back to the home.
 * `?seed=N` on the home route is carried into the sessions started from it (reproducible questions for tests).
 */
import './training.css';
import { CUSTOM_ID, type LevelDef, type SectionId } from '../../ear/types';
import { customLevel, getLevel, levelsFor } from '../../ear/levels';
import { loadCustomSelection } from '../../ear/settings';
import { renderHome } from './home';
import { startEarSession } from './session';

type Destroyable = { destroy(): void };
interface Ctx {
  host: HTMLElement;
  levelId: string;
  seed?: number;
  /** Back to the home (history-aware). */
  exit(): void;
  /** Replace the current session route (e.g. next level). */
  go(section: SectionId, levelId: string): void;
  alive(): boolean;
}

/** Session starters per section. A new group of levels (e.g. the rhythm chapters, section 'sheet-rhythm') adds one entry. */
const SESSION_STARTERS: Partial<Record<SectionId, (c: Ctx) => Promise<Destroyable | null>>> = {
  async intervals(c) { return startEar('intervals', c); },
  async chords(c) { return startEar('chords', c); },
  async progressions(c) {
    const [{ startProgSession }, levels, settings] = await Promise.all([
      import('./progSession'),
      import('../../ear/progressions/levels'),
      import('../../ear/progressions/settings'),
    ]);
    if (!c.alive()) return null;
    let level;
    if (c.levelId === CUSTOM_ID) {
      const cfg = await settings.loadProgCustom();
      if (cfg.ids.length >= 2) level = levels.customProgLevel(cfg);
    } else level = levels.getProgLevel(Number(c.levelId));
    if (!level || !c.alive()) return null;
    const next = level.custom ? undefined : levels.getProgLevel(level.n + 1);
    return startProgSession(c.host, {
      level, onExit: c.exit, ...(c.seed !== undefined ? { seed: c.seed } : {}),
      ...(next ? { onNextLevel: () => c.go('progressions', String(next.n)) } : {}),
    });
  },
  async 'sheet-rhythm'(c) {
    const [{ startRhythmSession }, levels, settings] = await Promise.all([
      import('../sheettrainer/rhythmSession'),
      import('../../sheettrainer/rhythmLevels'),
      import('../../sheettrainer/settings'),
    ]);
    if (!c.alive()) return null;
    const level = c.levelId === CUSTOM_ID ? levels.customRhythmLevel(await settings.loadRhythmCustomConfig()) : levels.getRhythmLevel(Number(c.levelId));
    if (!level) return null;
    return startRhythmSession(c.host, level, { onExit: c.exit, ...(c.seed !== undefined ? { seed: c.seed } : {}) });
  },
  async sheet(c) {
    const [{ startSheetSession }, levels, settings] = await Promise.all([
      import('../sheettrainer/session'),
      import('../../sheettrainer/levels'),
      import('../../sheettrainer/settings'),
    ]);
    if (!c.alive()) return null;
    const level = c.levelId === CUSTOM_ID ? levels.customLevel(await settings.loadCustomConfig()) : levels.getLevel(Number(c.levelId));
    if (!level) return null;
    return startSheetSession(c.host, level, { onExit: c.exit, ...(c.seed !== undefined ? { seed: c.seed } : {}) });
  },
};

async function startEar(section: 'intervals' | 'chords', c: Ctx): Promise<Destroyable | null> {
  let level: LevelDef | undefined;
  if (c.levelId === CUSTOM_ID) {
    const ids = await loadCustomSelection(section);
    if (ids && ids.length >= 2) level = customLevel(section, ids);
  } else level = getLevel(`${section}-${c.levelId}`);
  if (!level || !c.alive()) return null;
  const all = levelsFor(section);
  const i = all.findIndex((l) => l.id === level!.id);
  const next = i >= 0 ? all[i + 1] : undefined;
  return startEarSession(c.host, {
    level, onExit: c.exit, ...(c.seed !== undefined ? { seed: c.seed } : {}),
    ...(next ? { onNextLevel: () => c.go(section, next.id.slice(next.id.lastIndexOf('-') + 1)) } : {}),
  });
}

// Module state survives hash changes (the module stays loaded): which session route the app itself opened.
let pending = '';        // 'intervals/3' set by start()/go() just before the hash changes
let pushed = false;      // the current session entry was pushed from the home, so history.back() returns there

function parse(hash: string): { parts: string[]; seed?: number } {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const seedStr = new URLSearchParams(query).get('seed');
  const seed = seedStr !== null && /^\d+$/.test(seedStr) ? Number(seedStr) : undefined;
  return { parts: path.split('/').filter(Boolean).slice(1), ...(seed !== undefined ? { seed } : {}) };
}
const hashFor = (route: string, seed?: number) => `#/train${route ? '/' + route : ''}${seed !== undefined ? `?seed=${seed}` : ''}`;

function replaceHash(h: string) {
  history.replaceState(history.state, '', `${location.pathname}${location.search}${h}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Mounts the training area for the current hash; returns the cleanup. */
export function mountTraining(root: HTMLElement): () => void {
  const { parts, seed } = parse(location.hash);
  let cleanup: (() => void) | null = null;
  let dead = false;

  const home = () => {
    pending = '';
    pushed = false;
    cleanup = renderHome(root, {
      onBack: () => { location.hash = '#/'; },
      start: (section, levelId) => {
        pending = `${section}/${levelId}`;
        pushed = true;
        location.hash = hashFor(pending, seed);
      },
    });
  };

  if (parts.length >= 2 && SESSION_STARTERS[parts[0] as SectionId]) {
    const route = `${parts[0]}/${parts[1]}`;
    if (pending !== route) { replaceHash(hashFor('', seed)); return () => {}; }   // refresh / pasted link: home
    const host = document.createElement('div');
    host.className = 'tr-session-host';
    host.style.cssText = 'height:100dvh;min-height:0;display:block;background:#F4EFE4';
    root.replaceChildren(host);
    let session: Destroyable | null = null;
    const exit = () => {
      if (dead) return;
      if (pushed) { pushed = false; history.back(); } else replaceHash(hashFor('', seed));
    };
    const go = (section: SectionId, levelId: string) => {
      pending = `${section}/${levelId}`;
      replaceHash(hashFor(pending, seed));
    };
    void SESSION_STARTERS[parts[0] as SectionId]!({ host, levelId: parts[1], ...(seed !== undefined ? { seed } : {}), exit, go, alive: () => !dead })
      .then((s) => {
        if (dead) s?.destroy();
        else if (s) session = s;
        else replaceHash(hashFor('', seed));
      })
      .catch(() => { if (!dead) replaceHash(hashFor('', seed)); });
    cleanup = () => { session?.destroy(); session = null; };
  } else {
    home();
  }
  return () => {
    dead = true;
    cleanup?.();
  };
}
