import type { WedgeState, WheelItem, WheelLabels } from '../../ear/types';
import './earTheme.css';
import './wheel.css';

export interface WheelOptions {
  items: WheelItem[];
  labels: WheelLabels;
  onPick(id: string): void;
  onReplay(): void;
}
export type CenterSpec = { kind: 'replay' | 'playing' } | { kind: 'text'; text: string };
export interface Wheel {
  /** The wrapper element inside the host (SVG + hint pill). */
  el: HTMLElement;
  /** Animated entrance (wedges pop in from the centre). Resolves when finished (immediately with reduced motion). */
  enter(): Promise<void>;
  /** Change the answers between questions: spin + re-pop. Identical id list: only spin and reset states. */
  swap(items: WheelItem[]): Promise<void>;
  setState(id: string, state: WedgeState): void;
  resetStates(): void;
  /** While locked, wedge taps/keys are ignored (the centre replay button still works). */
  lock(locked: boolean): void;
  setCenter(c: { kind: 'replay' | 'text' | 'playing'; text?: string }): void;
  /** Change the label mode later (re-lays the labels out). */
  setLabels(labels: WheelLabels): void;
  destroy(): void;
}

const NS = 'http://www.w3.org/2000/svg';
const VB = 190;       // viewBox is -190..190
const R_OUT = 168;
const R_IN = 62;
const R_DISC = 50;
const GAP = 3;        // paper gap between wedges (user units)
const MARK_R = 12;
const LABEL_OUT = R_OUT - MARK_R * 2 - 3; // labels stay inside this radius so the ✓/✗ badge never collides

/** fill tint, dark text colour per colorSlot (voice palette order). */
const TINTS: [string, string][] = [
  ['#F5C4B3', '#712B13'], // coral
  ['#9FE1CB', '#085041'], // teal
  ['#B5D4F4', '#0C447C'], // blue
  ['#FAC775', '#633806'], // amber
  ['#CECBF6', '#3C3489'], // purple
  ['#F4C0D1', '#72243E'], // pink
  ['#C0DD97', '#27500A'], // green
  ['#D3D1C7', '#444441'], // gray
];

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  for (const k of kids) e.append(k);
  return e;
}
const pt = (r: number, a: number): [number, number] => [r * Math.sin(a), -r * Math.cos(a)];
const f = (n: number) => n.toFixed(2);

/** Annular sector from angle a0 to a1 (clockwise from the top) with constant-width paper gaps on both sides. */
function sectorPath(a0: number, a1: number, n: number): string {
  const g = n === 1 ? 0 : GAP / 2;
  const oa0 = a0 + g / R_OUT, oa1 = a1 - g / R_OUT, ia0 = a0 + g / R_IN, ia1 = a1 - g / R_IN;
  const [x0, y0] = pt(R_OUT, oa0), [x1, y1] = pt(R_OUT, oa1), [x2, y2] = pt(R_IN, ia1), [x3, y3] = pt(R_IN, ia0);
  const big = oa1 - oa0 > Math.PI ? 1 : 0;
  return `M${f(x0)} ${f(y0)}A${R_OUT} ${R_OUT} 0 ${big} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${R_IN} ${R_IN} 0 ${big} 0 ${f(x3)} ${f(y3)}Z`;
}

/** Neighbouring wedges (incl. last/first) never share a colour slot. */
function pickSlots(items: WheelItem[]): number[] {
  const out: number[] = [];
  items.forEach((it, i) => {
    let s = ((it.colorSlot % 8) + 8) % 8;
    const clash = (v: number) => v === out[i - 1] || (i === items.length - 1 && items.length > 1 && v === out[0]);
    for (let t = 0; t < 8 && clash(s); t++) s = (s + 1) % 8;
    out.push(s);
  });
  return out;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(s: string, px: number): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return s.length * px * 0.58;
  measureCtx.font = `650 ${px}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  return measureCtx.measureText(s).width;
}

/** Break a label in two at the space nearest the middle (only when it is long). */
function breakLabel(s: string): string[] {
  if (s.length <= 8 || !s.includes(' ')) return [s];
  const mid = s.length / 2;
  let best = -1;
  for (let i = 0; i < s.length; i++) if (s[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return [s.slice(0, best), s.slice(best + 1)];
}

/** Largest font size (and a label radius) at which the text box lies fully inside the wedge's sector. */
function fitLabel(lines: string[], a0: number, a1: number, n: number): { fs: number; r: number } {
  const start = n <= 2 ? 24 : n <= 4 ? 21 : n <= 6 ? 18 : n <= 8 ? 16.5 : n <= 11 ? 18 : 17;
  const am = (a0 + a1) / 2, half = (a1 - a0) / 2;
  const inner = R_IN + 5, outer = LABEL_OUT;
  const mid = (inner + outer) / 2;
  for (let fs = start; fs >= 8; fs -= 0.5) {
    const w = Math.max(...lines.map((l) => textWidth(l, fs))) + 4, h = lines.length * fs * 1.12;
    for (const dr of [0, 5, -5, 10, -10, 15, -15]) {
      const r = mid + dr;
      const [cx, cy] = pt(r, am);
      let ok = true;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const x = cx + (sx * w) / 2, y = cy + (sy * h) / 2;
        const rr = Math.hypot(x, y);
        let da = Math.atan2(x, -y) - am; // angle from the wedge's mid direction
        da = Math.atan2(Math.sin(da), Math.cos(da));
        if (rr < inner || rr > outer || Math.abs(da) > half - (n > 1 ? GAP / 2 / Math.max(rr, 1) + 0.012 : 0)) ok = false;
      }
      if (ok) return { fs, r };
    }
  }
  return { fs: 8, r: mid };
}

interface WedgeRec { item: WheelItem; g: SVGGElement; pop: SVGGElement; mark: SVGGElement; cx: number; cy: number; state: WedgeState }

export function createWheel(host: HTMLElement, opts: WheelOptions): Wheel {
  let items = opts.items.slice();
  let labels = opts.labels;
  let locked = false;
  let destroyed = false;
  let gen = 0;
  let hintTimer: number | undefined;
  let wedges: WedgeRec[] = [];

  const wrap = document.createElement('div');
  wrap.className = 'ear-wheel-wrap';
  const root = svg('svg', { class: 'ear-wheel', viewBox: `0 0 ${VB * 2} ${VB * 2}`, role: 'group', 'aria-label': 'Answers' });
  // Everything is drawn around (0,0) inside this translated group. The viewBox starts at 0,0 so CSS transform-origin
  // (0 0 on .ring/.pop) means "the wheel's centre" in every engine; a viewBox starting at -190 made Chrome pivot at (190,190).
  const stage = svg('g', { class: 'stage', transform: `translate(${VB} ${VB})` });
  const ring = svg('g', { class: 'ring' });
  const centerG = svg('g', { class: 'center', role: 'button', tabindex: 0, 'aria-label': 'Replay', 'data-kind': 'replay' });
  const halo = svg('circle', { class: 'halo', r: R_DISC + 2 });
  const disc = svg('circle', { class: 'disc', r: R_DISC });
  const glyph = svg('g', { class: 'glyph' });
  const ctext = svg('text', { class: 'ctext' });
  centerG.append(halo, disc, glyph, ctext);
  stage.append(ring, centerG);
  root.append(stage);
  const hint = document.createElement('div');
  hint.className = 'ear-wheel-hint';
  hint.setAttribute('aria-hidden', 'true');
  wrap.append(root, hint);
  host.append(wrap);

  const isShort = () => items.length > 8 && labels !== 'full';

  function showHint(text: string, ms = 0) {
    if (!isShort()) return;
    hint.textContent = text;
    hint.classList.add('show');
    clearTimeout(hintTimer);
    if (ms) hintTimer = window.setTimeout(() => hint.classList.remove('show'), ms);
  }
  function hideHint(delay = 0) {
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => hint.classList.remove('show'), delay);
  }

  function build() {
    ring.replaceChildren();
    wedges = [];
    const n = items.length;
    const slots = pickSlots(items);
    const short = isShort();
    items.forEach((item, i) => {
      const a0 = (i * 2 * Math.PI) / n, a1 = ((i + 1) * 2 * Math.PI) / n;
      const [fill, dark] = TINTS[slots[i]];
      const g = svg('g', { class: 'wedge state-idle', role: 'button', tabindex: 0, 'aria-label': item.label, 'data-id': item.id, 'data-state': 'idle' });
      g.style.setProperty('--fill', fill);
      g.style.setProperty('--dark', dark);
      const pop = svg('g', { class: 'pop' });
      const shape = svg('path', { class: 'shape', d: sectorPath(a0, a1, n) });
      const lines = breakLabel(short ? item.short : item.label);
      const { fs, r } = fitLabel(lines, a0, a1, n);
      const [lx, ly] = pt(r, (a0 + a1) / 2);
      const text = svg('text', { class: 'label', x: f(lx), y: f(ly), 'font-size': fs, 'aria-hidden': 'true' });
      lines.forEach((ln, k) => {
        const ts = svg('tspan', { x: f(lx), dy: k === 0 ? `${((-(lines.length - 1) * 0.56) + 0.35).toFixed(3)}em` : '1.12em' }, ln);
        text.append(ts);
      });
      const [mx, my] = pt(R_OUT - MARK_R - 4, (a0 + a1) / 2);
      const mark = svg('g', { class: 'mark', transform: `translate(${f(mx)} ${f(my)})`, 'aria-hidden': 'true' },
        svg('circle', { r: MARK_R }),
        svg('path', { class: 'tick', d: 'M-5.5 0.5L-1.8 4.2L5.5 -4' }),
        svg('path', { class: 'cross', d: 'M-4.5 -4.5L4.5 4.5M4.5 -4.5L-4.5 4.5' }));
      pop.append(shape, text, mark);
      g.append(pop);
      const [cx, cy] = pt((R_IN + R_OUT) / 2, (a0 + a1) / 2);
      const rec: WedgeRec = { item, g, pop, mark, cx, cy, state: 'idle' };
      wedges.push(rec);
      g.addEventListener('click', () => pick(rec));
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(rec); }
      });
      g.addEventListener('pointerdown', () => showHint(item.label));
      g.addEventListener('pointerup', () => hideHint(900));
      g.addEventListener('pointerleave', () => hideHint(300));
      g.addEventListener('focus', () => showHint(item.label));
      g.addEventListener('blur', () => hideHint(0));
      ring.append(g);
    });
    root.setAttribute('data-count', String(n));
    root.classList.toggle('short', short);
  }

  function pick(w: WedgeRec) {
    if (locked || destroyed) return;
    showHint(w.item.label, 1400);
    opts.onPick(w.item.id);
  }

  const replay = () => { if (!destroyed) opts.onReplay(); };
  centerG.addEventListener('click', replay);
  centerG.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); replay(); } });

  function setCenter(c: { kind: 'replay' | 'text' | 'playing'; text?: string }) {
    centerG.setAttribute('data-kind', c.kind);
    glyph.replaceChildren();
    ctext.textContent = '';
    if (c.kind === 'text') {
      ctext.textContent = c.text ?? '';
      const sz = Math.max(11, Math.min(22, 82 / Math.max(3, (c.text ?? '').length) * 1.6));
      ctext.setAttribute('font-size', String(sz));
      centerG.setAttribute('aria-label', c.text ? `Replay (${c.text})` : 'Replay');
      return;
    }
    centerG.setAttribute('aria-label', 'Replay');
    if (c.kind === 'playing') {
      // two beamed eighth notes
      glyph.append(
        svg('ellipse', { cx: -9, cy: 12, rx: 6.5, ry: 5, transform: 'rotate(-20 -9 12)' }),
        svg('ellipse', { cx: 11, cy: 8, rx: 6.5, ry: 5, transform: 'rotate(-20 11 8)' }),
        svg('path', { class: 'stem', d: 'M-3.6 11V-14L16.6 -18V7' }));
    } else {
      // ↻ drawn as a path: 280° clockwise arc with an arrowhead
      glyph.append(
        svg('path', { class: 'arc', d: 'M14.7 8.5A17 17 0 1 1 10.9 -13' }),
        svg('path', { d: 'M17.2 -9.6L7.2 -9.2L12.8 -18Z' }));
    }
  }
  setCenter({ kind: 'replay' });
  build();

  // ---- animation helpers -------------------------------------------------------------------------------------
  const running: Animation[] = [];
  function anim(el: Element, kf: Keyframe[], o: KeyframeAnimationOptions): Animation | null {
    if (reduced() || !el.animate) return null;
    const a = el.animate(kf, o);
    running.push(a);
    const done = () => { const i = running.indexOf(a); if (i >= 0) running.splice(i, 1); };
    a.addEventListener('finish', done); a.addEventListener('cancel', done);
    return a;
  }
  const fin = (a: Animation | null) => (a ? a.finished.then(() => undefined, () => undefined) : Promise.resolve());
  const cancelAll = () => { for (const a of running.splice(0)) a.cancel(); };

  function popIn(): Promise<void> {
    const n = wedges.length;
    const step = n > 1 ? Math.min(45, 150 / (n - 1)) : 0;
    const ps: Promise<void>[] = [];
    wedges.forEach((w, i) => {
      ps.push(fin(anim(w.pop, [
        { transform: 'rotate(-32deg) scale(.15)', opacity: 0, offset: 0 },
        { transform: 'rotate(5deg) scale(1.1)', opacity: 1, offset: .62 },
        { transform: 'rotate(0deg) scale(1)', opacity: 1, offset: 1 },
      ], { duration: 420, delay: i * step, easing: 'cubic-bezier(.3,.9,.4,1)', fill: 'backwards' })));
    });
    return Promise.all(ps).then(() => undefined);
  }

  function enter(): Promise<void> {
    cancelAll();
    const my = ++gen;
    return popIn().then(() => { void my; });
  }

  function swap(next: WheelItem[]): Promise<void> {
    cancelAll();
    const my = ++gen;
    const same = next.length === items.length && next.every((it, i) => it.id === items[i].id);
    let shrinks: (Animation | null)[] = [];
    const rebuild = () => {
      if (destroyed || my !== gen) return;
      if (!same) { items = next.slice(); build(); } else {
        resetStates();
        // the old wedges stay: drop the held shrink (never leave a fill-mode transform behind) and ease back to full size
        shrinks.forEach((a, i) => { a?.cancel(); anim(wedges[i].pop, [{ transform: 'scale(.9)' }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' }); });
      }
      hint.classList.remove('show');
    };
    if (reduced()) { rebuild(); return Promise.resolve(); }
    const spin = anim(ring, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 560, easing: 'cubic-bezier(.55,.05,.35,1)' });
    // shrink the old wedges a little, swap at the quickest point of the spin, re-pop the new ones
    shrinks = wedges.map((w) => anim(w.pop, [{ transform: 'scale(1)' }, { transform: 'scale(.9)' }], { duration: 190, fill: 'forwards' }));
    return new Promise<void>((resolve) => {
      window.setTimeout(() => {
        if (my !== gen) return resolve();
        rebuild();
        if (!same) void popIn();
      }, 190);
      fin(spin).then(() => {
        if (my !== gen) return resolve();
        // let the re-pop finish
        window.setTimeout(resolve, same ? 0 : 150 + Math.min(45, 150 / Math.max(1, items.length - 1)) * (items.length - 1) + 120);
      });
    });
  }

  function resetStates() {
    for (const w of wedges) applyState(w, 'idle', false);
  }

  function applyState(w: WedgeRec, st: WedgeState, animate: boolean) {
    for (const a of w.g.getAnimations()) a.cancel();
    w.state = st;
    w.g.setAttribute('data-state', st);
    w.g.className.baseVal = `wedge state-${st}${locked ? ' locked' : ''}`;
    w.g.setAttribute('aria-label', st === 'right' ? `${w.item.label}, correct` : st === 'wrong' ? `${w.item.label}, wrong` : st === 'missed' ? `${w.item.label}, the right answer` : w.item.label);
    if (!animate || reduced()) return;
    if (st === 'right' || st === 'missed') {
      const delay = st === 'missed' ? 550 : 0;
      anim(w.g, [{ transform: 'scale(1)' }, { transform: 'scale(1.1)', offset: .4 }, { transform: 'scale(1)' }], { duration: 520, delay, easing: 'ease-out' });
      anim(w.mark, [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.5)', opacity: 1, offset: .55 }, { transform: 'scale(.9)', offset: .78 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 560, delay: delay + 80, easing: 'ease-out', fill: 'backwards' });
      if (st === 'right') {
        const rip = svg('circle', { class: 'ripple', cx: f(w.cx), cy: f(w.cy), r: 14 });
        rip.style.transformBox = 'fill-box'; rip.style.transformOrigin = 'center';
        w.g.append(rip);
        const a = anim(rip, [{ transform: 'scale(.5)', opacity: .9 }, { transform: 'scale(4)', opacity: 0 }], { duration: 650, easing: 'ease-out' });
        fin(a).then(() => rip.remove());
        if (!a) rip.remove();
      }
    } else if (st === 'wrong') {
      anim(w.g, [{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-5px)' },
        { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 360, easing: 'ease-in-out' });
      anim(w.mark, [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.35)', opacity: 1, offset: .6 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 400, delay: 380, easing: 'ease-out', fill: 'backwards' });
    }
  }

  return {
    el: wrap,
    enter,
    swap,
    setState(id, state) {
      const w = wedges.find((x) => x.item.id === id);
      if (w) applyState(w, state, true);
    },
    resetStates,
    lock(l) {
      locked = l;
      root.classList.toggle('locked', l);
      for (const w of wedges) w.g.classList.toggle('locked', l);
    },
    setCenter,
    setLabels(l) {
      labels = l;
      const states = wedges.map((w) => [w.item.id, w.state] as const);
      build();
      for (const [id, st] of states) if (st !== 'idle') { const w = wedges.find((x) => x.item.id === id); if (w) applyState(w, st, false); }
    },
    destroy() {
      destroyed = true;
      gen++;
      cancelAll();
      clearTimeout(hintTimer);
      wrap.remove();
    },
  };
}
