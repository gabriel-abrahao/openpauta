/**
 * Sheet trainer: on-screen piano keyboard sized to a key range. White keys are at least 44 px wide; when the range
 * does not fit the screen the board scrolls sideways (and is scrolled to the notes). Plays the app's piano tone.
 */
import { midiName, whiteToMidi, isBlack, type KeyboardRange } from '../../sheettrainer/pitch';
import { playTone, releaseTone } from '../piano';

export interface KeyboardView {
  el: HTMLElement;
  /** Show the keys of a range (replaces the previous board) and scroll `focusMidi` into view. */
  setRange(r: KeyboardRange, focusMidi?: number): void;
  setLabels(all: boolean): void;
  /** Visual states per key: 'hint' pulse, 'ok' green, 'bad' coral (auto-clears). */
  mark(midi: number, cls: 'hint' | 'ok' | 'bad', ms?: number): void;
  clearMarks(cls?: string): void;
  keyEl(midi: number): HTMLElement | undefined;
  /** Called for each press with the MIDI number and performance.now(). */
  onDown: ((midi: number, t: number) => void) | null;
  onUp: ((midi: number, t: number) => void) | null;
  muted: boolean;
  /** Time source for the press time stamps (default performance.now; tests inject a fake). */
  clock: () => number;
  destroy(): void;
}

const MIN_W = 44;
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

export function createKeyboard(host: HTMLElement): KeyboardView {
  const wrap = document.createElement('div');
  wrap.className = 'st-kb';
  const board = document.createElement('div');
  board.className = 'st-keys';
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', 'Piano keyboard');
  wrap.append(board);
  host.append(wrap);

  const keys = new Map<number, HTMLElement>();
  const down = new Map<number, number>();    // pointerId -> midi
  const marks = new Map<string, number>();
  let labelsAll = false;
  let range: KeyboardRange = { firstWhite: 35, lastWhite: 42 };
  let focus: number | undefined;

  const view: KeyboardView = {
    el: wrap, onDown: null, onUp: null, muted: false, clock: () => performance.now(),
    setRange(r, f) { range = r; focus = f; build(); },
    setLabels(all) { labelsAll = all; build(); },
    mark(midi, cls, ms) {
      const k = keys.get(midi);
      if (!k) return;
      k.classList.add(cls);
      const id = `${midi}:${cls}`;
      clearTimeout(marks.get(id));
      if (ms) marks.set(id, window.setTimeout(() => k.classList.remove(cls), ms));
    },
    clearMarks(cls) {
      for (const k of keys.values()) for (const c of cls ? [cls] : ['hint', 'ok', 'bad']) k.classList.remove(c);
    },
    keyEl: (m) => keys.get(m),
    destroy() { for (const m of new Set(down.values())) releaseTone(m); wrap.remove(); },
  };

  function press(midi: number, pid: number) {
    if (down.has(pid)) return;
    down.set(pid, midi);
    keys.get(midi)?.classList.add('down');
    if (!view.muted) playTone(midi);
    view.onDown?.(midi, view.clock());
  }
  function release(pid: number) {
    const midi = down.get(pid);
    if (midi === undefined) return;
    down.delete(pid);
    if (![...down.values()].includes(midi)) keys.get(midi)?.classList.remove('down');
    window.setTimeout(() => { if (![...down.values()].includes(midi)) releaseTone(midi); }, 120);
    view.onUp?.(midi, view.clock());
  }

  function build() {
    keys.clear();
    board.replaceChildren();
    const n = range.lastWhite - range.firstWhite + 1;
    const avail = Math.max(MIN_W, wrap.clientWidth || host.clientWidth || 360);
    const w = Math.max(MIN_W, Math.min(64, Math.floor(avail / n)));
    const scroll = w * n > avail + 1;
    wrap.classList.toggle('scroll', scroll);
    board.style.width = `${w * n}px`;
    board.style.setProperty('--w', `${w}px`);
    for (let i = 0; i < n; i++) {
      const wi = range.firstWhite + i;
      const midi = whiteToMidi(wi);
      const k = document.createElement('button');
      k.type = 'button';
      k.className = 'st-key white';
      k.dataset.midi = String(midi);
      k.setAttribute('aria-label', midiName(midi));
      k.style.left = `${i * w}px`;
      k.style.width = `${w}px`;
      const isC = midi % 12 === 0;
      if (labelsAll || isC) {
        const l = document.createElement('span');
        l.textContent = isC ? `C${Math.floor(midi / 12) - 1}` : LETTERS[((wi % 7) + 7) % 7];
        k.append(l);
      }
      keys.set(midi, k);
      board.append(k);
    }
    for (let i = 0; i < n; i++) {
      const midi = whiteToMidi(range.firstWhite + i) + 1;
      if (i === n - 1 || !isBlack(midi)) continue;
      const k = document.createElement('button');
      k.type = 'button';
      k.className = 'st-key black';
      k.dataset.midi = String(midi);
      k.setAttribute('aria-label', midiName(midi));
      const bw = Math.round(w * 0.62);
      k.style.left = `${(i + 1) * w - bw / 2}px`;
      k.style.width = `${bw}px`;
      keys.set(midi, k);
      board.append(k);
    }
    if (scroll && focus !== undefined) {
      const f = keys.get(focus);
      const left = f ? parseFloat(f.style.left) : 0;
      requestAnimationFrame(() => { wrap.scrollLeft = Math.max(0, left - (avail - w) / 2); });
    } else wrap.scrollLeft = 0;
  }

  board.addEventListener('pointerdown', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('.st-key');
    if (!t) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press(Number(t.dataset.midi), e.pointerId);
  });
  const end = (e: PointerEvent) => release(e.pointerId);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  board.addEventListener('contextmenu', (e) => e.preventDefault());
  // keyboard (computer) support: a w s e d f t g y h u j k = C … C
  const MAP: Record<string, number> = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12 };
  const onKey = (e: KeyboardEvent, isDown: boolean) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const off = MAP[e.key.toLowerCase()];
    if (off === undefined || (e.target as HTMLElement | null)?.closest?.('input,textarea')) return;
    const base = whiteToMidi(range.firstWhite);
    const midi = base + off;
    if (!keys.has(midi)) return;
    if (isDown) press(midi, 1000 + off); else release(1000 + off);
  };
  const kd = (e: KeyboardEvent) => onKey(e, true);
  const ku = (e: KeyboardEvent) => onKey(e, false);
  window.addEventListener('keydown', kd);
  window.addEventListener('keyup', ku);
  const destroy = view.destroy;
  view.destroy = () => {
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', kd);
    window.removeEventListener('keyup', ku);
    destroy();
  };
  new ResizeObserver(() => { if (keys.size && Math.abs((wrap.clientWidth || 0) - lastW) > 2) { lastW = wrap.clientWidth; build(); } }).observe(wrap);
  let lastW = 0;
  return view;
}
