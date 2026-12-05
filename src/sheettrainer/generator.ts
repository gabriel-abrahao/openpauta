/** Sheet trainer: exercise generator. Seeded PRNG option, no immediate repeats, uniform quarter-note timing. */
import type { SpelledNote } from '../ear/types';
import type { Alter, Clef, Exercise, ExerciseEvent, SheetLevel } from './model';
import { keySigAlters, needsLedger, spell, STEPS } from './pitch';
import { createRhythmGenerator } from './rhythmGenerator';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SheetGenerator { next(): Exercise }
export interface GeneratorOptions { seed?: number; rng?: () => number }

const signature = (e: Exercise) => `${e.clef}|${e.keySig ?? 0}|${e.events.map((ev) => ev.notes.map((n) => n.midi).join('+')).join(',')}`;

export function createGenerator(level: SheetLevel, opts: GeneratorOptions = {}): SheetGenerator {
  const rng = opts.rng ?? mulberry32(opts.seed ?? Math.floor(Math.random() * 2 ** 31));
  if (level.rhythm) return createRhythmGenerator(level, rng);
  const spec = level.spec;
  const int = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rng() * a.length)];
  let index = 0;
  let lastSig = '';

  /** Sharp/flat alteration allowed on this letter (no E#, B#, Cb, Fb). */
  const accidentalFor = (dia: number): Alter => {
    const step = STEPS[((dia % 7) + 7) % 7];
    const opts: Alter[] = [];
    if (step !== 'E' && step !== 'B') opts.push(1);
    if (step !== 'C' && step !== 'F') opts.push(-1);
    return pick(opts);
  };

  function chordDias(lo: number, hi: number, size: number): number[] {
    if (size === 2) {
      const b = int(lo, hi - 1);
      return [b, int(b + 1, Math.min(b + 7, hi))];
    }
    const r = int(lo, Math.max(lo, hi - 4));
    const dias = [r, r + 2, r + 4];
    if (rng() < (spec.inversionChance ?? 0)) {
      const k = int(1, 2);
      for (let i = 0; i < k; i++) dias.push(dias.shift()! + 7);
    }
    return dias;
  }

  function build(): Exercise {
    const clef: Clef = pick(spec.clefs);
    const [lo, hi] = pick(spec.ranges[clef] ?? [[28, 35]]);
    const keySig = spec.keySigs?.length ? pick(spec.keySigs) : undefined;
    const ks = keySigAlters(keySig ?? 0);
    const count = int(spec.len[0], spec.len[1]);
    const w = spec.chordWeights ?? [1, 0, 0];
    const total = w[0] + w[1] + w[2];
    const events: ExerciseEvent[] = [];
    let prevKey = '';
    for (let i = 0; i < count; i++) {
      let size = 1;
      if (total > 0) { const r = rng() * total; size = r < w[0] ? 1 : r < w[0] + w[1] ? 2 : 3; }
      let notes: SpelledNote[] = [];
      for (let tries = 0; tries < 20; tries++) {
        const dias = size === 1 ? [int(lo, hi)] : chordDias(lo, hi, size);
        notes = dias.map((d) => {
          const step = STEPS[((d % 7) + 7) % 7];
          const alter: Alter = keySig ? ks[step] : rng() < spec.accidentalChance ? accidentalFor(d) : 0;
          return spell(d, alter);
        });
        if (new Set(notes.map((n) => n.midi)).size !== notes.length) continue;
        notes.sort((a, b) => a.midi - b.midi);
        if (notes.map((n) => n.midi).join('+') !== prevKey) break;     // no immediate repeat inside the phrase
      }
      prevKey = notes.map((n) => n.midi).join('+');
      events.push({ notes, startBeat: i, durationBeats: 1 });
    }
    const ex: Exercise = { index, clef, ...(keySig ? { keySig } : {}), events };
    // Teaching requirements: an accidental / an altered note / a ledger note at least once.
    if (spec.forceAccidental && !events.some((e) => e.notes.some((n) => n.alter !== 0))) {
      const ev = pick(events);
      const j = int(0, ev.notes.length - 1);
      const d = ev.notes[j].octave * 7 + STEPS.indexOf(ev.notes[j].step);
      ev.notes[j] = spell(d, accidentalFor(d));
    }
    if (keySig && !events.some((e) => e.notes.some((n) => n.alter !== 0))) throw new Error('retry');
    if (spec.needLedger && !events.some((e) => e.notes.some((n) => needsLedger(n.octave * 7 + STEPS.indexOf(n.step), clef)))) throw new Error('retry');
    return ex;
  }

  return {
    next(): Exercise {
      for (let tries = 0; tries < 40; tries++) {
        let ex: Exercise;
        try { ex = build(); } catch { continue; }
        const sig = signature(ex);
        if (sig === lastSig && tries < 39) continue;
        lastSig = sig;
        ex.index = index++;
        return ex;
      }
      const ex = build();
      ex.index = index++;
      return ex;
    },
  };
}
