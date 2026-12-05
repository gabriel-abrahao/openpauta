/**
 * Sheet trainer, rhythm chapters: draws a rhythm Exercise as real notation on one or more systems (SVG, Bravura glyphs):
 * clef, time signature(s), bar lines, note heads of every value, stems, flags, beams (primary and secondary), dots, ties,
 * rests, triplet brackets with a '3'. Bars wrap into systems when they do not fit the 300-unit-wide view box, so the
 * staff stays legible at 360 px. Every event is its own <g class="st-ev"> (coloured through `color`), like the pitch staff.
 * All melodies live in C4..G4, so every stem points up.
 */
import { diaOf, type Exercise } from '../../sheettrainer/model';
import { beamGroups, tupletGroups } from '../../sheettrainer/rhythm';

const NS = 'http://www.w3.org/2000/svg';
export const RW = 300;                 // view box width
const S = 12;                          // staff space
const HS = S / 2;                      // one diatonic step
const BOT = 30;                        // dia of the bottom staff line (treble E4)
const hw = S * 0.6;

const G = {
  clef: '', whole: '', half: '', quarter: '', eighth: '', sixteenth: '',
  flag8: '', flag16: '',
};
const digit = (n: number) => String.fromCharCode(0xe080 + n);
const mk = (name: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

const BASE_W: Record<string, number> = { w: 46, h: 34, q: 24, e: 17.5, s: 12 };
const slotWidth = (v: string, dots: number, tuplet: boolean) => (tuplet ? 13.5 : BASE_W[v]) * (dots ? 1.3 : 1);

export interface RhythmLayout {
  svg: SVGSVGElement;
  evEls: SVGGElement[];
  /** Per event: system index, x of the head, x of the next slot (or the barline) and the cursor span. */
  pos: { sys: number; x: number; end: number }[];
  sys: { top: number; bottom: number; endX: number }[];
  cursor: SVGLineElement;
  annotate(i: number, text: string, cls: string): void;
  clearAnnotations(): void;
}

export function drawRhythm(ex: Exercise, opts: { showNames: boolean }): RhythmLayout {
  const bars = ex.bars ?? [];
  const barEvents: number[][] = bars.map(() => []);
  ex.events.forEach((e, i) => barEvents[e.bar ?? 0].push(i));
  const beams = beamGroups(ex);
  const beamOf = new Map<number, number[]>();
  for (const g of beams) for (const i of g) beamOf.set(i, g);
  const tups = tupletGroups(ex);
  const tupOf = new Map<number, number[]>();
  for (const g of tups) for (const i of g) tupOf.set(i, g);

  // ---- pack bars into systems
  const widths = barEvents.map((idx) => idx.reduce((a, i) => a + slotWidth(ex.events[i].value ?? 'q', ex.events[i].dots ?? 0, !!ex.events[i].tuplet), 0));
  const TS = 18;
  const FIXED = 12;
  const systems: { bars: number[]; startX: number; f: number }[] = [];
  let cur: number[] = [];
  const startXOf = (first: number) => 50 + (first === 0 || bars[first].showMeter ? TS : 0);
  const fits = (list: number[]) => {
    const fixed = list.reduce((a, b, k) => a + FIXED + (k > 0 && bars[b].showMeter ? TS : 0), 0);
    return fixed + list.reduce((a, b) => a + widths[b], 0) <= RW - 6 - startXOf(list[0]);
  };
  bars.forEach((_, b) => {
    if (cur.length && !fits([...cur, b])) { systems.push({ bars: cur, startX: startXOf(cur[0]), f: 1 }); cur = []; }
    cur.push(b);
  });
  if (cur.length) systems.push({ bars: cur, startX: startXOf(cur[0]), f: 1 });
  systems.forEach((sy, k) => {
    const fixed = sy.bars.reduce((a, b, j) => a + FIXED + (j > 0 && bars[b].showMeter ? TS : 0), 0);
    const slots = sy.bars.reduce((a, b) => a + widths[b], 0);
    const room = RW - 6 - sy.startX - fixed;
    sy.f = Math.max(1, Math.min(k === systems.length - 1 ? 1.2 : 1.6, room / slots));
  });

  // ---- vertical layout
  const sysHasTuplet = systems.map((sy) => sy.bars.some((b) => barEvents[b].some((i) => ex.events[i].tuplet)));
  const topDia = (k: number) => (sysHasTuplet[k] ? 43 : 40);
  const BOTTOM_DIA = opts.showNames ? 22.5 : 24.5;
  let yAcc = 2;
  const sysInfo = systems.map((_, k) => {
    const top = yAcc;
    const h = (topDia(k) - BOTTOM_DIA) * HS;
    yAcc += h + 8;
    return { top, bottom: top + h, endX: 0 };
  });
  const H = yAcc - 4;
  const yOf = (k: number, d: number) => sysInfo[k].top + (topDia(k) - d) * HS;

  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', `0 0 ${RW} ${H}`);
  svg.setAttribute('class', 'st-svg st-rhythm');
  svg.setAttribute('role', 'img');
  const m0 = bars[0];
  svg.setAttribute('aria-label', `Rhythm, ${m0?.num}/${m0?.den}, ${bars.length} ${bars.length === 1 ? 'bar' : 'bars'}`);

  const evEls: SVGGElement[] = ex.events.map((_, i) => mk('g', { class: `st-ev${ex.events[i].rest ? ' st-restev' : ''}`, 'data-i': i, 'data-state': 'todo' }) as SVGGElement);
  const pos: RhythmLayout['pos'] = ex.events.map(() => ({ sys: 0, x: 0, end: 0 }));
  const headX: number[] = [];
  const stemTip = new Map<number, number>();    // event -> y of the stem tip (for beams and brackets)
  const annEls = new Map<number, SVGElement>();

  systems.forEach((sy, k) => {
    const yl = (d: number) => yOf(k, d);
    for (let i = 0; i < 5; i++) svg.append(mk('line', { class: 'st-line', x1: 4, x2: RW - 4, y1: yl(BOT + 2 * i), y2: yl(BOT + 2 * i) }));
    svg.append(mk('text', { class: 'st-glyph st-clef', x: 6, y: yl(32), 'font-size': S * 4 }, G.clef));
    const meterAt = (x: number, b: number) => {
      const nb = String(bars[b].num), db = String(bars[b].den);
      const put = (s: string, y: number) => s.split('').forEach((c, j) => svg.append(mk('text', { class: 'st-glyph st-ts', x: x + 2 + j * 9, y, 'font-size': S * 4 }, digit(+c))));
      put(nb, yl(34)); put(db, yl(30));
    };
    let x = 50;
    if (sy.bars[0] === 0 || bars[sy.bars[0]].showMeter) { meterAt(x, sy.bars[0]); x += TS; }
    sy.bars.forEach((b, j) => {
      if (j > 0 && bars[b].showMeter) { meterAt(x + 2, b); x += TS; }
      x += 6;
      const idx = barEvents[b];
      idx.forEach((i) => {
        const ev = ex.events[i];
        const w = slotWidth(ev.value ?? 'q', ev.dots ?? 0, !!ev.tuplet) * sy.f;
        const cx = x + hw + 1;
        headX[i] = cx;
        pos[i] = { sys: k, x: cx, end: x + w };
        drawEvent(i, k, cx, x, w);
        x += w;
      });
      x += FIXED - 6;
      const last = k === systems.length - 1 && j === sy.bars.length - 1 && b === bars.length - 1;
      svg.append(mk('line', { class: 'st-bar', x1: x - 2, x2: x - 2, y1: yl(38), y2: yl(30) }));
      if (last) svg.append(mk('line', { class: 'st-bar st-bar-end', x1: x + 1.5, x2: x + 1.5, y1: yl(38), y2: yl(30) }));
      sysInfo[k].endX = x - 2;
      idx.forEach((i) => { if (pos[i].end > x - 2) pos[i].end = x - 2; });
      const lastI = idx[idx.length - 1];
      pos[lastI].end = Math.min(pos[lastI].end, x - 2);
    });
  });

  function drawEvent(i: number, k: number, cx: number, slotX: number, slotW: number) {
    const ev = ex.events[i];
    const g = evEls[i];
    const yl = (d: number) => yOf(k, d);
    const v = ev.value ?? 'q';
    if (ev.rest) {
      const glyph = v === 'w' ? G.whole : v === 'h' ? G.half : v === 'q' ? G.quarter : v === 'e' ? G.eighth : G.sixteenth;
      const base = v === 'w' ? 36 : v === 'h' ? 34 : 34;
      g.append(mk('text', { class: 'st-glyph st-rest', 'data-v': v, x: slotX + 1, y: yl(base), 'font-size': S * 4 }, glyph));
      if (ev.dots) g.append(mk('circle', { class: 'st-dot', cx: slotX + 15, cy: yl(35), r: 1.6 }));
      svg.append(g);
      return;
    }
    const d = diaOf(ev.notes[0]);
    const y = yl(d);
    g.append(mk('rect', { class: 'st-halo', x: cx - 15, y: yl(Math.max(d + 8, 38)) , width: 30, height: yl(Math.min(d - 3, 26)) - yl(Math.max(d + 8, 38)), rx: 10 }));
    for (let l = BOT - 2; l >= d; l -= 2) g.append(mk('line', { class: 'st-ledger', x1: cx - hw - 4, x2: cx + hw + 4, y1: yl(l), y2: yl(l) }));
    const hollow = v === 'w' || v === 'h';
    g.append(mk('ellipse', {
      class: `st-nh${hollow ? ' hollow' : ''}`, cx, cy: y, rx: v === 'w' ? hw * 1.3 : hw, ry: S * 0.5,
      ...(v === 'w' ? {} : { transform: `rotate(-20 ${cx} ${y})` }), 'data-midi': ev.notes[0].midi, 'data-v': v,
    }));
    if (ev.dots) g.append(mk('circle', { class: 'st-dot', cx: cx + hw + 4.5, cy: d % 2 === 0 ? yl(d + 1) : y, r: 1.7 }));
    if (v !== 'w') {
      const grp = beamOf.get(i);
      const sx = cx + hw - 0.7;
      let tipDia = d + 6;
      if (grp) tipDia = Math.max(...grp.map((j) => diaOf(ex.events[j].notes[0]))) + 6.5;
      const tipY = yl(tipDia);
      stemTip.set(i, tipY);
      g.append(mk('line', { class: 'st-stem', x1: sx, x2: sx, y1: y, y2: tipY }));
      if (!grp && (v === 'e' || v === 's')) g.append(mk('text', { class: 'st-glyph st-flag', 'data-v': v, x: sx - 0.7, y: tipY, 'font-size': S * 4 }, v === 'e' ? G.flag8 : G.flag16));
    }
    if (opts.showNames) g.append(mk('text', { class: 'st-name', x: cx, y: yl(23.2), 'text-anchor': 'middle' }, `${ev.notes[0].step}`));
    svg.append(g);
    void slotW;
  }

  // ---- beams, tuplet brackets, ties (drawn on top, neutral ink)
  for (const grp of beams) {
    const k = pos[grp[0]].sys;
    const xs = grp.map((i) => headX[i] + hw - 0.7);
    const yTip = stemTip.get(grp[0])!;
    svg.append(mk('rect', { class: 'st-beam', x: xs[0] - 0.7, y: yTip, width: xs[xs.length - 1] - xs[0] + 1.4, height: 4.6 }));
    // secondary beams over runs of sixteenths
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) svg.append(mk('rect', { class: 'st-beam st-beam2', x: headX[run[0]] + hw - 1.4, y: yTip + 7, width: headX[run[run.length - 1]] - headX[run[0]] + 1.4, height: 3.6 }));
      else if (run.length === 1) {
        const j = grp.indexOf(run[0]);
        const toLeft = j > 0;
        const xx = headX[run[0]] + hw - 0.7;
        svg.append(mk('rect', { class: 'st-beam st-beam2 stub', x: toLeft ? xx - 6 : xx, y: yTip + 7, width: 6.7, height: 3.6 }));
      }
      run = [];
    };
    for (const i of grp) { if (ex.events[i].value === 's') run.push(i); else flush(); }
    flush();
    void k;
  }
  for (const grp of tups) {
    const k = pos[grp[0]].sys;
    if (pos[grp[2]].sys !== k) continue;
    const x1 = headX[grp[0]] - hw, x2 = headX[grp[2]] + hw + 0.5;
    const tip = Math.min(...grp.map((i) => stemTip.get(i) ?? 1e9));
    const yb = tip - 7;
    const xm = (x1 + x2) / 2;
    svg.append(mk('path', { class: 'st-tuplet', d: `M${x1} ${yb + 4}V${yb}H${xm - 6}M${xm + 6} ${yb}H${x2}V${yb + 4}` }));
    svg.append(mk('text', { class: 'st-tupnum', x: xm, y: yb + 4, 'text-anchor': 'middle' }, '3'));
  }
  ex.events.forEach((ev, i) => {
    if (!ev.tieFromPrev || i === 0) return;
    const a = pos[i - 1], b = pos[i];
    const yA = yOf(a.sys, diaOf(ex.events[i - 1].notes[0])) + 7;
    const yB = yOf(b.sys, diaOf(ev.notes[0])) + 7;
    const arc = (x1: number, y1: number, x2: number, y2: number) => svg.append(mk('path', { class: 'st-tie', d: `M${x1} ${y1}Q${(x1 + x2) / 2} ${Math.max(y1, y2) + 8} ${x2} ${y2}` }));
    if (a.sys === b.sys) arc(a.x + 2, yA, b.x - 2, yB);
    else { arc(a.x + 2, yA, sysInfo[a.sys].endX - 2, yA); arc(50, yB, b.x - 2, yB); }
  });

  // ---- playhead + annotations
  const cursor = mk('line', { class: 'st-cursor', x1: 0, x2: 0, y1: 0, y2: 0, visibility: 'hidden' }) as SVGLineElement;
  svg.append(cursor);
  const annotate = (i: number, text: string, cls: string) => {
    annEls.get(i)?.remove();
    if (ex.events[i].rest) return;
    const k = pos[i].sys;
    const t = mk('text', { class: `st-ann ${cls}`, x: headX[i], y: yOf(k, 23.4), 'text-anchor': 'middle' }, text);
    svg.append(t);
    annEls.set(i, t);
  };
  return {
    svg, evEls, pos, sys: sysInfo, cursor, annotate,
    clearAnnotations() { annEls.forEach((e) => e.remove()); annEls.clear(); },
  };
}
