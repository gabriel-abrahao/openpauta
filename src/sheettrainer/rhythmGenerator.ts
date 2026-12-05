/**
 * Sheet trainer, rhythm chapters: the exercise generator. Pure, seeded (rng injected by generator.ts).
 *
 * A bar is filled with UNITS (a quarter, a pair of eighths, a triplet, 'eighth quarter eighth' ...). A unit may only
 * start where its `align` divides the position in the bar, so the notation never needs odd beaming or ties (apart from
 * the ties the level asks for): halves start on beats 1 and 3 of 4/4, a whole note only at bar start, and so on.
 * Everything is counted in ticks (TPQ per quarter), so bars add up exactly, triplets included.
 */
import type { Exercise, ExerciseEvent, MeterId, NoteValue, SheetLevel } from './model';
import { METERS, TPQ, barTicks, valueOfTicks } from './rhythm';
import { spell } from './pitch';

interface Cell { t: number; rest?: boolean; tup?: boolean }
interface Unit { id: string; fam: string; cells: Cell[]; align: number; meters: MeterId[]; feat?: string; w: number }
const N = (t: number, tup = false): Cell => ({ t, ...(tup ? { tup } : {}) });
const R = (t: number): Cell => ({ t, rest: true });
const SIMPLE: MeterId[] = ['4/4', '3/4', '2/4'];
const EVEN: MeterId[] = ['4/4', '2/4'];
const U = (id: string, fam: string, cells: Cell[], align: number, meters: MeterId[], w: number, feat?: string): Unit => ({ id, fam, cells, align, meters, w, ...(feat ? { feat } : {}) });

export const UNITS: Unit[] = [
  U('q', 'q', [N(48)], 48, SIMPLE, 5),
  U('h4', 'h', [N(96)], 96, EVEN, 3), U('h3', 'h', [N(96)], 48, ['3/4'], 3),
  U('w', 'w', [N(192)], 192, ['4/4'], 1),
  U('ee', 'ee', [N(24), N(24)], 48, SIMPLE, 4),
  U('qr', 'qr', [R(48)], 48, SIMPLE, 2),
  U('hr4', 'hr', [R(96)], 96, EVEN, 1), U('hr3', 'hr', [R(96)], 48, ['3/4'], 1),
  U('er', 'er', [N(24), R(24)], 48, SIMPLE, 1.5),
  U('hd4', 'hd', [N(144)], 192, ['4/4'], 2, 'dot'), U('hd3', 'hd', [N(144)], 144, ['3/4'], 2, 'dot'),
  U('qde', 'qde', [N(72), N(24)], 48, SIMPLE, 3, 'dot'),
  U('ssss', 'ssss', [N(12), N(12), N(12), N(12)], 48, SIMPLE, 2.5, 's'),
  U('ess', 'ess', [N(24), N(12), N(12)], 48, SIMPLE, 2, 's'),
  U('sse', 'sse', [N(12), N(12), N(24)], 48, SIMPLE, 2, 's'),
  U('tr', 'tr', [N(16, true), N(16, true), N(16, true)], 48, SIMPLE, 3, 'trip'),
  U('eqe', 'eqe', [N(24), N(48), N(24)], 48, SIMPLE, 3, 'sync'),
  U('ree', 'ree', [R(24), N(24)], 48, SIMPLE, 3, 'sync'),
  // 6/8: compound beats of 72 ticks
  U('c3', 'c3', [N(24), N(24), N(24)], 72, ['6/8'], 4),
  U('cqe', 'cqe', [N(48), N(24)], 72, ['6/8'], 3),
  U('cqd', 'cqd', [N(72)], 72, ['6/8'], 3, 'dot'),
  U('cqdr', 'cqdr', [R(72)], 72, ['6/8'], 1),
];
/** Every family id the levels may name. */
export const UNIT_FAMILIES = [...new Set(UNITS.map((u) => u.fam))];

const mulFloor = (r: () => number, a: number, b: number) => a + Math.floor(r() * (b - a + 1));

export function createRhythmGenerator(level: SheetLevel, rng: () => number): { next(): Exercise } {
  const spec = level.rhythm!;
  let index = 0;
  let lastSig = '';
  const int = (a: number, b: number) => mulFloor(rng, a, b);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rng() * a.length)];

  function build(): Exercise {
    const nBars = int(spec.bars[0], spec.bars[1]);
    let meters: MeterId[];
    if (spec.mixed || (spec.mixedChance && rng() < spec.mixedChance)) {
      const [m1, m2] = pick([['3/4', '4/4'], ['4/4', '3/4'], ['2/4', '4/4'], ['3/4', '2/4']] as MeterId[][]);
      meters = Array.from({ length: nBars }, (_, i) => (i % 2 ? m2 : m1));
    } else {
      const m = pick(spec.meters);
      meters = Array.from({ length: nBars }, () => m);
    }
    const events: ExerciseEvent[] = [];
    const bars: Exercise['bars'] = [];
    const feats = new Set<string>();
    let tick = 0;
    let lastRest = false;
    meters.forEach((mid, bar) => {
      const m = METERS[mid];
      const len = barTicks(m);
      bars!.push({ startBeat: tick / TPQ, beats: len / TPQ, num: m.num, den: m.den, showMeter: bar === 0 || meters[bar - 1] !== mid });
      let pos = 0;
      while (pos < len) {
        const first = events.length === 0;
        const cands = UNITS.filter((u) => spec.units.includes(u.fam) && u.meters.includes(mid) && pos % u.align === 0 && u.cells.reduce((a, c) => a + c.t, 0) <= len - pos
          && !(first && u.cells[0].rest) && !(lastRest && u.cells[0].rest));
        if (!cands.length) throw new Error('retry');
        // required features get a boost until they have occurred
        const total = cands.reduce((a, u) => a + u.w * (u.feat && (spec.need ?? []).includes(u.feat) && !feats.has(u.feat) ? 2.5 : 1), 0);
        let r = rng() * total;
        let u = cands[0];
        for (const c of cands) { r -= c.w * (c.feat && (spec.need ?? []).includes(c.feat) && !feats.has(c.feat) ? 2.5 : 1); if (r <= 0) { u = c; break; } }
        if (u.feat) feats.add(u.feat);
        for (const c of u.cells) {
          const v = valueOfTicks(c.t, !!c.tup)!;
          events.push({
            notes: [], startBeat: tick / TPQ, durationBeats: c.t / TPQ, value: v.value, dots: v.dots, bar,
            ...(c.rest ? { rest: true } : {}), ...(c.tup ? { tuplet: true } : {}),
          });
          tick += c.t;
          pos += c.t;
          lastRest = !!c.rest;
        }
      }
    });
    // ties: join two notes of at least a quarter that follow each other (preferably across a bar line)
    if (spec.ties && rng() < 0.7) {
      const pairs: number[] = [];
      for (let i = 0; i + 1 < events.length; i++) {
        const a = events[i], b = events[i + 1];
        const long = (e: ExerciseEvent) => !e.rest && (e.value === 'q' || e.value === 'h') && !e.dots && !e.tuplet;
        if (long(a) && long(b) && i > 0 - 1) pairs.push(i);
      }
      const across = pairs.filter((i) => events[i].bar !== events[i + 1].bar);
      const pool = across.length && rng() < 0.7 ? across : pairs;
      if (pool.length) { events[pick(pool) + 1].tieFromPrev = true; feats.add('tie'); }
    }
    const need = spec.need ?? [];
    if (need.length && !need.some((f) => feats.has(f))) throw new Error('retry');
    if (need.includes('s') && !feats.has('s')) throw new Error('retry');
    if (need.includes('trip') && !feats.has('trip')) throw new Error('retry');
    if (need.includes('sync') && !feats.has('sync')) throw new Error('retry');
    const onsets = events.filter((e) => !e.rest && !e.tieFromPrev).length;
    if (onsets < 3 && events.length > 2) throw new Error('retry');
    if (onsets < 2) throw new Error('retry');
    // pitches: repeated or stepwise inside C4..G4
    let d = int(28, 32);
    let prev: ExerciseEvent | undefined;
    for (const ev of events) {
      if (ev.rest) continue;
      if (ev.tieFromPrev && prev) { ev.notes = prev.notes; prev = ev; continue; }
      if (prev) {
        const r = rng();
        let step = r < 0.25 ? 0 : r < 0.625 ? 1 : -1;
        if (d + step < 28 || d + step > 32) step = -step;
        d += step;
      }
      ev.notes = [spell(d)];
      prev = ev;
    }
    return { index, clef: 'treble', events, rhythm: true, bars };
  }

  const sig = (e: Exercise) => e.events.map((x) => `${x.startBeat}:${x.rest ? 'r' : x.notes[0]?.midi}:${x.tieFromPrev ? 't' : ''}`).join(',') + e.bars!.map((b) => `${b.num}/${b.den}`).join();
  return {
    next() {
      for (let tries = 0; tries < 60; tries++) {
        let ex: Exercise;
        try { ex = build(); } catch { continue; }
        const s = sig(ex);
        if (s === lastSig && tries < 59) continue;
        lastSig = s;
        ex.index = index++;
        return ex;
      }
      throw new Error(`rhythm generator could not build a phrase for ${level.id}`);
    },
  };
}
export type { NoteValue };
