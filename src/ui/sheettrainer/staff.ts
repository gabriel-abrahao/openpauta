/**
 * Sheet trainer: a big SVG staff for one Exercise (clef, key signature, notes and chords, ledger lines, accidentals,
 * optional note names). Drawn by hand (Bravura glyphs for clefs/accidentals) so every note can be coloured and
 * highlighted on its own. Event states: todo | current | done | miss (done, but with a wrong key on the way).
 */
import { diaOf, type Exercise } from '../../sheettrainer/model';
import { bottomLineDia, keySigAlters, keySigPositions, noteName } from '../../sheettrainer/pitch';
import { drawRhythm, type RhythmLayout } from './rhythmStaff';

const NS = 'http://www.w3.org/2000/svg';
const S = 12;            // staff space in user units
const W = 270;           // viewBox width (small, so the staff is drawn large on phones)
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let fontLoaded = false;
/** Loads Bravura (shipped in /font for alphaTab) once; the clef and accidentals appear when it is ready. */
export function loadMusicFont(): void {
  if (fontLoaded || typeof FontFace === 'undefined') return;
  fontLoaded = true;
  const f = new FontFace('BravuraSheet', `url(${new URL('font/Bravura.woff2', document.baseURI).href})`);
  void f.load().then((ff) => document.fonts.add(ff)).catch(() => { fontLoaded = false; });
}

const el = (name: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

export type EventState = 'todo' | 'current' | 'done' | 'miss';
export interface StaffOptions { showNames: boolean }
export interface StaffView {
  el: HTMLElement;
  render(ex: Exercise, opts: StaffOptions): void;
  setState(eventIndex: number, state: EventState): void;
  /** Flash the current event coral and shake the staff a little. */
  flashWrong(eventIndex: number): void;
  /** Highlight the event being played back (-1 = none). */
  setPlaying(eventIndex: number): void;
  /** Rhythm staff: move the playhead to a beat (null = hide it). No effect on the pitch staff. */
  setCursor(beat: number | null): void;
  /** Rhythm staff: a small caption under a note ('+34', 'miss'); `cls` = 'ok' | 'bad'. */
  annotate(eventIndex: number, text: string, cls: string): void;
  clearAnnotations(): void;
  destroy(): void;
}

export function createStaff(host: HTMLElement): StaffView {
  loadMusicFont();
  const box = document.createElement('div');
  box.className = 'st-staff';
  host.append(box);
  let svg: SVGSVGElement | null = null;
  let evEls: SVGGElement[] = [];
  let rl: RhythmLayout | null = null;
  let rex: Exercise | null = null;

  function render(ex: Exercise, opts: StaffOptions) {
    if (ex.rhythm) {
      rl = drawRhythm(ex, opts);
      rex = ex;
      evEls = rl.evEls;
      svg?.remove();
      svg = rl.svg;
      box.append(svg);
      return;
    }
    rl = null; rex = null;
    const b = bottomLineDia(ex.clef);
    const all = ex.events.flatMap((e) => e.notes.map(diaOf));
    const topDia = Math.max(b + 12, Math.max(...all) + 3);
    const botDia = Math.min(b - 4, Math.min(...all) - 2);
    const y = (d: number) => (topDia - d) * (S / 2) + 4;
    const names = opts.showNames ? 18 : 0;
    const H = (topDia - botDia) * (S / 2) + 8 + names;
    const s = document.createElementNS(NS, 'svg') as SVGSVGElement;
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    s.setAttribute('class', 'st-svg');
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', `${ex.clef} clef, ${ex.events.length} ${ex.events.length === 1 ? 'event' : 'events'}`);
    // staff lines
    for (let i = 0; i < 5; i++) s.append(el('line', { class: 'st-line', x1: 4, x2: W - 4, y1: y(b + 2 * i), y2: y(b + 2 * i) }));
    // clef
    s.append(el('text', { class: 'st-glyph st-clef', x: 8, y: y(ex.clef === 'treble' ? b + 2 : b + 6), 'font-size': S * 4 }, ex.clef === 'treble' ? '' : ''));
    // key signature
    const fifths = ex.keySig ?? 0;
    let x = 50;
    for (const d of keySigPositions(fifths, ex.clef)) {
      s.append(el('text', { class: 'st-glyph st-ks', x, y: y(d), 'font-size': S * 4 }, fifths > 0 ? '' : ''));
      x += 11;
    }
    const x0 = fifths ? x + 18 : 76;
    const step = (W - 10 - x0) / ex.events.length;
    const accState = new Map<string, number>();
    const ks = keySigAlters(fifths);
    evEls = [];
    const hw = S * 0.6;
    ex.events.forEach((ev, i) => {
      const cx = x0 + step * (i + 0.5);
      const g = el('g', { class: 'st-ev', 'data-i': i, 'data-state': i === 0 ? 'current' : 'todo' }) as SVGGElement;
      const notes = ev.notes.map((n) => ({ n, d: diaOf(n) })).sort((p, q) => p.d - q.d);
      const lo = notes[0].d;
      const hi = notes[notes.length - 1].d;
      const up = b + 4 - lo >= hi - (b + 4);
      const dx = new Map<number, number>();
      // seconds: the note that shares a stem side is displaced to the other side
      if (up) {
        for (let k = 1; k < notes.length; k++) if (notes[k].d - notes[k - 1].d === 1 && !dx.has(notes[k - 1].d)) dx.set(notes[k].d, 2 * hw - 1);
      } else {
        for (let k = notes.length - 2; k >= 0; k--) if (notes[k + 1].d - notes[k].d === 1 && !dx.has(notes[k + 1].d)) dx.set(notes[k].d, -(2 * hw - 1));
      }
      g.append(el('rect', { class: 'st-halo', x: cx - 16, y: y(hi) - 18, width: 32, height: y(lo) - y(hi) + 36, rx: 10 }));
      const accCols: number[] = [];
      let leftMost = cx - hw;
      for (const { n, d } of notes) {
        const nx = cx + (dx.get(d) ?? 0);
        leftMost = Math.min(leftMost, nx - hw);
        // ledger lines
        const lines: number[] = [];
        for (let l = b - 2; l >= d; l -= 2) lines.push(l);
        for (let l = b + 10; l <= d; l += 2) lines.push(l);
        for (const l of lines) g.append(el('line', { class: 'st-ledger', x1: nx - hw - 4, x2: nx + hw + 4, y1: y(l), y2: y(l) }));
        g.append(el('ellipse', { class: 'st-nh', cx: nx, cy: y(d), rx: hw, ry: S * 0.5, transform: `rotate(-20 ${nx} ${y(d)})`, 'data-midi': n.midi }));
      }
      // stem
      const sx = up ? cx + hw - 0.6 : cx - hw + 0.6;
      const yMid = y(b + 4);
      const tip = up ? Math.min(y(hi) - S * 3.5, yMid) : Math.max(y(lo) + S * 3.5, yMid);
      g.append(el('line', { class: 'st-stem', x1: sx, x2: sx, y1: up ? y(lo) : y(hi), y2: tip }));
      // accidentals (shown when the note differs from what the key signature / earlier notes of the phrase say)
      for (const { n, d } of [...notes].reverse()) {
        const id = `${n.step}${n.octave}`;
        const cur = accState.get(id) ?? ks[n.step];
        if (n.alter !== cur) {
          let col = accCols.findIndex((last) => Math.abs(last - d) >= 6);
          if (col < 0) { col = accCols.length; accCols.push(d); } else accCols[col] = d;
          g.append(el('text', { class: 'st-glyph st-acc', x: leftMost - 3 - col * 10, y: y(d), 'font-size': S * 4, 'text-anchor': 'end' }, n.alter === 0 ? '' : n.alter > 0 ? '' : ''));
        }
        accState.set(id, n.alter);
      }
      if (opts.showNames) g.append(el('text', { class: 'st-name', x: cx, y: H - 4, 'text-anchor': 'middle' }, notes.map((p) => noteName(p.n, false)).join(' ')));
      s.append(g);
      evEls.push(g);
    });
    svg?.remove();
    svg = s;
    box.append(s);
  }

  return {
    el: box,
    render,
    setState(i, st) { evEls[i]?.setAttribute('data-state', st); },
    setPlaying(i) { evEls.forEach((g, k) => g.classList.toggle('playing', k === i)); },
    flashWrong(i) {
      const g = evEls[i];
      if (!g) return;
      g.classList.add('flash');
      window.setTimeout(() => g.classList.remove('flash'), 420);
      if (!reduced()) {
        box.classList.remove('shake');
        void box.offsetWidth;
        box.classList.add('shake');
      }
    },
    setCursor(beat) {
      if (!rl || !rex) return;
      const c = rl.cursor;
      if (beat === null) { c.setAttribute('visibility', 'hidden'); return; }
      const evs = rex.events;
      let i = evs.findIndex((e) => beat >= e.startBeat - 1e-9 && beat < e.startBeat + e.durationBeats - 1e-9);
      if (i < 0) i = beat < 0 ? 0 : evs.length - 1;
      const p = rl.pos[i];
      const nextX = i + 1 < evs.length && rl.pos[i + 1].sys === p.sys ? rl.pos[i + 1].x : rl.sys[p.sys].endX;
      const f = Math.min(1, Math.max(0, (beat - evs[i].startBeat) / evs[i].durationBeats));
      const x = p.x + f * (nextX - p.x);
      const s = rl.sys[p.sys];
      c.setAttribute('x1', String(x)); c.setAttribute('x2', String(x));
      c.setAttribute('y1', String(s.top - 1)); c.setAttribute('y2', String(s.bottom + 1));
      c.setAttribute('visibility', 'visible');
    },
    annotate(i, text, cls) { rl?.annotate(i, text, cls); },
    clearAnnotations() { rl?.clearAnnotations(); },
    destroy() { box.remove(); },
  };
}
