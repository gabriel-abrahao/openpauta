/** Sheet trainer, rhythm chapters: shared pure helpers (exact time grid, meters, beaming). No DOM. */
import type { Exercise, MeterId, NoteValue } from './model';

/** Ticks per quarter note. 48 = 2*2*2*2*3, so halves, eighths, sixteenths and triplet eighths are all whole numbers. */
export const TPQ = 48;
export const METERS: Record<MeterId, { num: number; den: number }> = {
  '4/4': { num: 4, den: 4 }, '3/4': { num: 3, den: 4 }, '2/4': { num: 2, den: 4 }, '6/8': { num: 6, den: 8 },
};
export const meterOf = (id: MeterId) => METERS[id];
/** Length of a bar in ticks: num * (4/den) quarters. */
export const barTicks = (m: { num: number; den: number }): number => Math.round((m.num * 4 * TPQ) / m.den);
/** One count-in click spans this many quarter beats (a quarter in x/4, an eighth in 6/8). */
export const clickBeats = (m: { den: number }): number => 4 / m.den;
/** Beaming / pulse cell in ticks: a quarter, except in 6/8 where it is the dotted quarter. */
export const cellTicks = (m: { num: number; den: number }): number => (m.den === 8 && m.num % 3 === 0 ? 72 : TPQ);

export const ticksOf = (beats: number): number => Math.round(beats * TPQ);

/** The written value and dot for a duration in ticks, or undefined when it has no single symbol. */
export function valueOfTicks(t: number, tuplet = false): { value: NoteValue; dots: 0 | 1 } | undefined {
  if (tuplet) return t === 16 ? { value: 'e', dots: 0 } : t === 32 ? { value: 'q', dots: 0 } : undefined;
  const m: Record<number, { value: NoteValue; dots: 0 | 1 }> = {
    192: { value: 'w', dots: 0 }, 144: { value: 'h', dots: 1 }, 96: { value: 'h', dots: 0 }, 72: { value: 'q', dots: 1 },
    48: { value: 'q', dots: 0 }, 36: { value: 'e', dots: 1 }, 24: { value: 'e', dots: 0 }, 12: { value: 's', dots: 0 },
  };
  return m[t];
}

/** Meter of a bar of the exercise. */
export const barMeter = (ex: Exercise, bar: number): { num: number; den: number } => {
  const b = ex.bars?.[bar];
  return b ? { num: b.num, den: b.den } : { num: 4, den: 4 };
};

/**
 * Beam groups: runs of consecutive eighth/sixteenth NOTES (rests break a beam) inside one pulse cell of one bar, two or
 * more members. Event indices, in order. Quarter notes and longer are never beamed.
 */
export function beamGroups(ex: Exercise): number[][] {
  const groups: number[][] = [];
  let cur: number[] = [];
  let curKey = '';
  const flush = () => { if (cur.length >= 2) groups.push(cur); cur = []; curKey = ''; };
  ex.events.forEach((ev, i) => {
    const beamable = !ev.rest && (ev.value === 'e' || ev.value === 's') && !ev.dots;
    if (!beamable) { flush(); return; }
    const bar = ev.bar ?? 0;
    const b = ex.bars?.[bar];
    const off = ticksOf(ev.startBeat - (b?.startBeat ?? 0));
    const key = `${bar}:${Math.floor(off / cellTicks(barMeter(ex, bar)))}`;
    if (key !== curKey) { flush(); curKey = key; }
    cur.push(i);
  });
  flush();
  return groups;
}

/** Triplet groups: runs of three consecutive tuplet events. */
export function tupletGroups(ex: Exercise): number[][] {
  const out: number[][] = [];
  let run: number[] = [];
  ex.events.forEach((ev, i) => {
    if (ev.tuplet) { run.push(i); if (run.length === 3) { out.push(run); run = []; } } else run = [];
  });
  return out;
}

/** Indices of the events a player has to start (notes that are not tied from the previous one). */
export const onsetIndices = (ex: Exercise): number[] =>
  ex.events.map((e, i) => (!e.rest && !e.tieFromPrev ? i : -1)).filter((i) => i >= 0);

/** Sounding length in beats of the onset at `i`, tied continuations included. */
export function soundingBeats(ex: Exercise, i: number): number {
  let d = ex.events[i].durationBeats;
  for (let k = i + 1; k < ex.events.length && ex.events[k].tieFromPrev; k++) d += ex.events[k].durationBeats;
  return d;
}

/** A tiny description for messages: bar and beat of an event, 1-based ('bar 2, beat 3'). */
export function whereIs(ex: Exercise, i: number): string {
  const ev = ex.events[i];
  const b = ex.bars?.[ev.bar ?? 0];
  const beat = ev.startBeat - (b?.startBeat ?? 0);
  const cb = b ? clickBeats(b) : 1;
  const n = Math.round((beat / cb) * 100) / 100;
  return `bar ${(ev.bar ?? 0) + 1}, beat ${n + 1}`;
}
