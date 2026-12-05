/**
 * Sheet trainer dev page, `#/sheet-dev`: a self-contained full-screen overlay listing the levels; tapping one opens a
 * session. Test hooks on `window.__sheet`. Not used by the real UI (the integration agent wires the real navigation).
 */
import '../ui/ear/earTheme.css';
import '../ui/sheettrainer/sheetTheme.css';
import { clearProgress, getSummary, saveResult } from '../ear/progress';
import { createGenerator, mulberry32 } from './generator';
import { createJudge } from './judge';
import { LEVELS, customLevel, DEFAULT_CUSTOM } from './levels';
import { keyboardRange } from './pitch';
import * as settings from './settings';
import { startSheetSession, type SheetSession } from '../ui/sheettrainer/session';
import { RHYTHM_LEVELS, customRhythmLevel, DEFAULT_RHYTHM_CUSTOM, SHEET_RHYTHM_SECTION, toleranceMs } from './rhythmLevels';
import { createRhythmJudge } from './rhythmJudge';
import * as rhythm from './rhythm';
import { db } from '../library/db';
import { exportEarData, mergeEarData } from '../ear/progress';
import { openRhythmCustom, openRhythmOptions } from '../ui/sheettrainer/rhythmOptions';
import { clickLog } from '../ui/sheettrainer/click';
import { openSheetCustom } from '../ui/sheettrainer/customSheet';
import { openSheetOptions } from '../ui/sheettrainer/optionsSheet';
import { playLog } from '../ui/sheettrainer/playback';
import type { SheetLevel } from './model';

declare global { interface Window { __sheet: Record<string, unknown> } }

const root = document.createElement('div');
root.className = 'ear-root';
root.id = 'sheet-dev';
Object.assign(root.style, { position: 'fixed', inset: '0', zIndex: '60', background: '#F4EFE4', overflow: 'hidden' });
document.body.append(root);

let session: SheetSession | null = null;
let seed: number | undefined;
/** Fake clock for tests: with `on`, sessions read `now` instead of performance.now(). */
const fake = { on: false, now: 0 };
const clock = () => (fake.on ? fake.now : performance.now());

function home() {
  session?.destroy();
  session = null;
  root.replaceChildren();
  const wrap = document.createElement('div');
  Object.assign(wrap.style, { height: '100%', overflowY: 'auto', padding: '16px 14px 28px', display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '480px', margin: '0 auto' });
  const h1 = Object.assign(document.createElement('h1'), { className: 'ear-title', textContent: 'Sheet reading' });
  const sub = Object.assign(document.createElement('p'), { className: 'ear-muted', textContent: 'Dev page. Pick a level.' });
  wrap.append(h1, sub);
  const add = (l: SheetLevel) => {
    const b = document.createElement('button');
    b.className = 'ear-card tilt st-lvl';
    b.dataset.level = l.id;
    Object.assign(b.style, { textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'block', width: '100%' });
    b.innerHTML = '';
    const t = Object.assign(document.createElement('div'), { className: 'ear-subtitle', textContent: l.n ? `${l.n}. ${l.title}` : l.title });
    const d = Object.assign(document.createElement('div'), { className: 'ear-muted', textContent: l.blurb });
    const stars = Object.assign(document.createElement('span'), { className: 'ear-stars' });
    stars.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    void getSummary(l.key).then((s) => stars.setAttribute('data-n', String(s.stars)));
    b.append(t, d, stars);
    b.onclick = () => open(l);
    wrap.append(b);
  };
  LEVELS.forEach(add);
  const h2 = Object.assign(document.createElement('h2'), { className: 'ear-title', textContent: SHEET_RHYTHM_SECTION.title });
  h2.style.marginTop = '14px';
  wrap.append(h2);
  RHYTHM_LEVELS.forEach(add);
  const rc = document.createElement('button');
  rc.className = 'ear-btn block'; rc.dataset.level = 'sheet-rhythm-custom'; rc.textContent = 'Custom rhythm…';
  rc.onclick = () => void openRhythmCustom((cfg) => open(customRhythmLevel(cfg)));
  const ro = document.createElement('button');
  ro.className = 'ear-btn block'; ro.dataset.act = 'rhythm-options'; ro.textContent = 'Rhythm options…';
  ro.onclick = () => void openRhythmOptions();
  wrap.append(rc, ro);
  const c = document.createElement('button');
  c.className = 'ear-btn block'; c.dataset.level = 'sheet-custom'; c.textContent = 'Custom chapter…';
  c.onclick = () => void openSheetCustom((cfg) => open(customLevel(cfg)));
  const o = document.createElement('button');
  o.className = 'ear-btn block'; o.dataset.act = 'home-options'; o.textContent = 'Options…';
  o.onclick = () => void openSheetOptions();
  wrap.append(c, o);
  root.append(wrap);
}

function open(l: SheetLevel) {
  session?.destroy();
  root.replaceChildren();
  session = startSheetSession(root, l, { onExit: home, clock, ...(seed !== undefined ? { seed } : {}) });
}

window.__sheet = {
  createGenerator, createJudge, mulberry32, LEVELS, customLevel, DEFAULT_CUSTOM, keyboardRange, settings,
  progress: { saveResult, getSummary, clearProgress },
  playLog, clickLog, fake,
  RHYTHM_LEVELS, customRhythmLevel, DEFAULT_RHYTHM_CUSTOM, createRhythmJudge, rhythm, toleranceMs,
  backup: { exportEarData, mergeEarData, kvDelete: (k: string) => db.kv.delete(k), kvGet: async (k: string) => (await db.kv.get(k))?.value },
  setSeed: (n?: number) => { seed = n; },
  home, open: (id: string) => open(LEVELS.find((x) => x.id === id) ?? RHYTHM_LEVELS.find((x) => x.id === id) ?? (id === 'sheet-rhythm-custom' ? customRhythmLevel(DEFAULT_RHYTHM_CUSTOM) : customLevel(DEFAULT_CUSTOM))),
  openLevel: open,
  ready: true,
};
home();
