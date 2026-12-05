/**
 * Ear trainer: question generator. Pure TypeScript, deterministic given a seed (or an injected rng).
 *  - key memory: sameKeyChance (default 0.33) of repeating the previous tonic, else a uniformly random OTHER pitch class
 *  - item choice: shuffled bag (equal frequency over a session), never the previous item when the bag has an alternative
 *  - register: the lowest sounding note lies in the register window (the window is widened by the smallest amount when
 *    the chosen pitch class does not occur inside it); the highest note is at most MIDI 88
 */
import type { ChordPlay, EarSettings, IntervalPlay, PlayStyle, Question, QuestionGenerator, Register, SectionId } from './types';
import { buildNotes, chooseSpelling, getItem } from './theory';

export interface GeneratorOptions {
  section: SectionId;
  itemIds: string[];
  settings: EarSettings;
  rng?: () => number;
  seed?: number;
}

export const REGISTER_WINDOWS: Record<Register, [number, number]> = { low: [55, 65], middle: [60, 71], high: [67, 77] };
export const MAX_MIDI = 88;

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

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createGenerator(opts: GeneratorOptions): QuestionGenerator {
  const rng = opts.rng ?? (opts.seed !== undefined ? mulberry32(opts.seed) : Math.random);
  const s = opts.settings;
  const sameKeyChance = typeof s.sameKeyChance === 'number' ? s.sameKeyChance : 0.33;
  const ids = opts.itemIds.filter((id) => { const it = getItem(id); return it && it.section === opts.section; });
  if (!ids.length) throw new Error('createGenerator: no valid items');

  let index = 0;
  let prevTonic: number | undefined;
  let prevItem: string | undefined;
  let bag: string[] = [];

  function nextItem(): string {
    if (!bag.length) bag = shuffle(ids.slice(), rng);
    let pos = bag.findIndex((id) => id !== prevItem);   // bag is shuffled, so the first non-repeat is a uniform pick
    if (pos < 0) pos = 0;                                 // only the repeat is left (or a single-item exercise)
    const [id] = bag.splice(pos, 1);
    return id;
  }

  function nextTonic(): number {
    if (prevTonic === undefined) return Math.floor(rng() * 12);
    if (rng() < sameKeyChance) return prevTonic;
    const o = Math.floor(rng() * 11);
    return o >= prevTonic ? o + 1 : o;
  }

  function nextStyle(section: SectionId): PlayStyle {
    if (section === 'intervals') {
      const p: IntervalPlay = s.intervalPlay ?? 'ascending';
      if (p === 'mixed') return (['ascending', 'descending', 'together'] as const)[Math.floor(rng() * 3)];
      return p;
    }
    const c: ChordPlay = s.chordPlay ?? 'block';
    return c === 'both' ? 'arpeggio+block' : c;
  }

  return {
    next(): Question {
      const itemId = nextItem();
      const item = getItem(itemId)!;
      const tonicPc = nextTonic();
      const style = nextStyle(item.section);
      let inversion = 0;
      if (item.section === 'chords' && s.inversions) inversion = Math.floor(rng() * item.semitones.length);

      const sp = chooseSpelling(item, tonicPc);
      const semis = item.semitones;
      const lowOff = semis[inversion];
      const topOff = Math.max(semis[semis.length - 1], inversion > 0 ? semis[inversion - 1] + 12 : -1);
      const [lo, hi] = REGISTER_WINDOWS[s.register] ?? REGISTER_WINDOWS.middle;
      const roots: number[] = [];
      for (let w = 0; w < 12 && !roots.length; w++) {
        for (let r = tonicPc; r <= 120; r += 12) {
          const low = r + lowOff, top = r + topOff;
          if (low >= lo - w && low <= hi + w && top <= MAX_MIDI) roots.push(r);
        }
      }
      const rootMidi = roots.length ? roots[Math.floor(rng() * roots.length)] : tonicPc + 60;

      let notes = buildNotes(sp, rootMidi, inversion);
      if (style === 'descending') notes = notes.slice().reverse();

      const q: Question = {
        index: index++, section: item.section, itemId, keyTonic: tonicPc, keyName: sp.tonic.name,
        notes, style, inversion,
      };
      prevTonic = tonicPc; prevItem = itemId;
      return q;
    },
  };
}

export function answerName(itemId: string): string { return getItem(itemId)?.name ?? itemId; }

const ORDINAL = ['', '1st', '2nd', '3rd'];

/** Short caption for the revealed sheet: 'Minor 3rd · up', 'F♯ minor · arpeggio then block', 'C dominant 7th · 1st inversion'. */
export function describeQuestion(q: Question): string {
  const name = answerName(q.itemId);
  if (q.section === 'intervals') {
    const dir = q.style === 'descending' ? 'down' : q.style === 'together' ? 'together' : 'up';
    return `${name} · ${dir}`;
  }
  const parts = [`${q.keyName} ${name.charAt(0).toLowerCase()}${name.slice(1)}`];
  if (q.style === 'arpeggio') parts.push('arpeggio');
  else if (q.style === 'arpeggio+block') parts.push('arpeggio then block');
  if (q.inversion > 0) parts.push(`${ORDINAL[q.inversion] ?? q.inversion + 'th'} inversion`);
  return parts.join(' · ');
}
