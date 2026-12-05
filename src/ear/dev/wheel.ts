import type { WheelItem } from '../types';
import { createWheel, type Wheel } from '../../ui/ear/wheel';
import { createProgressStrip, type ProgressStrip } from '../../ui/ear/progressStrip';
import '../../ui/ear/earTheme.css';

/** Mock answers: 14 intervals, ids/labels like the real data. */
const MOCK: WheelItem[] = ([
  ['m2', 'Minor 2nd', 'm2'], ['M2', 'Major 2nd', 'M2'], ['m3', 'Minor 3rd', 'm3'], ['M3', 'Major 3rd', 'M3'],
  ['P4', 'Perfect 4th', 'P4'], ['TT', 'Tritone', 'TT'], ['P5', 'Perfect 5th', 'P5'], ['m6', 'Minor 6th', 'm6'],
  ['M6', 'Major 6th', 'M6'], ['m7', 'Minor 7th', 'm7'], ['M7', 'Major 7th', 'M7'], ['P8', 'Octave', 'P8'],
  ['m9', 'Minor 9th', 'm9'], ['M9', 'Major 9th', 'M9'],
] as const).map(([id, label, short], i) => ({ id, label, short, colorSlot: i % 8 }));
export const mockItems = (n: number): WheelItem[] => MOCK.slice(0, Math.max(2, Math.min(14, n)));

const api = {
  createWheel, createProgressStrip, mockItems,
  picks: [] as string[], replays: 0,
  current: null as Wheel | null,
  strip: null as ProgressStrip | null,
  /** Mount (or re-mount) the demo wheel with n mock items on the demo page; returns it. */
  demo(n: number): Wheel { return mountDemo(n); },
};
// dev.ts's glob imports are hoisted above its own `window.__ear = …`, so create the object here if needed.
(window.__ear = window.__ear ?? {}).wheel = api;

let root: HTMLElement | null = null;
let slot: HTMLElement;
let cur = 5;
let pickedWrongId = 'm3';

function ensureRoot() {
  if (root) return;
  root = document.createElement('div');
  root.className = 'ear-root ear-dev-wheel';
  root.id = 'ear-dev-wheel';
  Object.assign(root.style, { position: 'fixed', inset: '0', zIndex: '60', overflowY: 'auto', background: '#F4EFE4', padding: '14px 16px 28px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' });
  const title = Object.assign(document.createElement('h1'), { className: 'ear-title', textContent: 'Ear wheel' });
  const stripHost = document.createElement('div');
  stripHost.style.width = '100%'; stripHost.style.maxWidth = '420px';
  slot = document.createElement('div');
  slot.style.width = '100%'; slot.style.maxWidth = '440px';
  const info = document.createElement('div');
  info.className = 'ear-muted'; info.id = 'ear-dev-info'; info.textContent = 'Tap a wedge';
  const ctl = document.createElement('div');
  ctl.className = 'ear-row'; ctl.style.justifyContent = 'center'; ctl.style.maxWidth = '420px';
  const chip = (label: string, fn: () => void) => {
    const b = document.createElement('button'); b.className = 'ear-chip'; b.textContent = label; b.addEventListener('click', fn); ctl.append(b); return b;
  };
  const next = document.createElement('button');
  next.className = 'ear-btn primary big block'; next.id = 'ear-dev-next'; next.textContent = 'Next';
  next.style.maxWidth = '420px';
  next.addEventListener('click', () => { api.current?.resetStates(); api.current?.lock(false); api.current?.setCenter({ kind: 'replay' }); void api.current?.swap(mockItems(cur)); advance(); });
  const right = () => api.current?.setState(rightId(), 'right');
  const wrong = () => { const w = api.current; if (!w) return; w.setState(pickedWrongId = mockItems(cur).find((i) => i.id !== rightId())!.id, 'wrong'); w.setState(rightId(), 'missed'); for (const it of mockItems(cur)) if (it.id !== rightId() && it.id !== pickedWrongId) w.setState(it.id, 'dim'); };
  chip('n −', () => cycle(cur - 1)); chip('n +', () => cycle(cur + 1));
  chip('Enter', () => void api.current?.enter());
  chip('Right', right); chip('Wrong', wrong);
  chip('Reset', () => api.current?.resetStates());
  let locked = false; const lk = chip('Lock', () => { locked = !locked; api.current?.lock(locked); lk.setAttribute('aria-pressed', String(locked)); });
  let playing = false; const pl = chip('Playing', () => { playing = !playing; api.current?.setCenter({ kind: playing ? 'playing' : 'replay' }); pl.setAttribute('aria-pressed', String(playing)); });
  const cnt = chip('Count text', () => api.current?.setCenter({ kind: 'text', text: '3/10' }));
  void cnt;
  root.append(title, stripHost, slot, info, next, ctl);
  document.body.append(root);
  api.strip?.destroy();
  api.strip = createProgressStrip(stripHost, 10);
  api.strip.set(0, 'right'); api.strip.set(1, 'wrong'); api.strip.set(2, 'right'); api.strip.set(3, 'current');
}
const rightId = () => mockItems(cur)[Math.min(2, cur - 1)].id;
let stripPos = 3;
function advance() { const s = api.strip!; s.set(stripPos, Math.random() < .6 ? 'right' : 'wrong'); stripPos = (stripPos + 1) % 10; if (stripPos === 0) for (let i = 0; i < 10; i++) s.set(i, 'todo'); s.set(stripPos, 'current'); }
function cycle(n: number) { cur = n < 2 ? 14 : n > 14 ? 2 : n; void api.current?.swap(mockItems(cur)); }

function mountDemo(n: number): Wheel {
  ensureRoot();
  cur = Math.max(2, Math.min(14, n));
  api.current?.destroy();
  const info = document.getElementById('ear-dev-info');
  const w = createWheel(slot, {
    items: mockItems(cur), labels: 'short',
    onPick(id) { api.picks.push(id); if (info) info.textContent = `picked ${id} (${api.picks.length})`; },
    onReplay() { api.replays++; if (info) info.textContent = `replay (${api.replays})`; },
  });
  api.current = w;
  return w;
}

function sync() {
  const on = location.hash === '#/ear-dev' || location.hash === '#/ear-dev/wheel';
  if (on) { if (!api.current) void mountDemo(cur).enter(); if (root) root.style.display = 'flex'; }
  else if (root) root.style.display = 'none';
}
window.addEventListener('hashchange', sync);
sync();
