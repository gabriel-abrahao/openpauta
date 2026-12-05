/**
 * Ear trainer: music theory. Interval and chord definitions, note spelling and formatting. Pure TypeScript, no DOM.
 *
 * Spelling model: every item is a stack of notes above its lowest note / root. Each stack note has a semitone offset
 * (ItemDef.semitones) and a letter offset (how many letter names above the root, 0 = same letter), so that a minor third
 * is always a "third" (C-E♭, never C-D♯). The tonic spelling is chosen per question: the common spelling of the pitch
 * class (C, D♭, D, E♭, E, F, F♯, G, A♭, A, B♭, B) unless that needs a double accidental somewhere in the stack, in which
 * case the enharmonic tonic is used (e.g. C dim7 is spelled from B♯, A♭ dim7 from G♯). If neither works, doubles are allowed.
 */
import type { ItemDef, SectionId, SpelledNote } from './types';

export type Step = SpelledNote['step'];
export const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Pitch class of each natural letter, indexed like STEPS. */
export const STEP_PC = [0, 2, 4, 5, 7, 9, 11];

// Wheel colour slots (0..7) are chosen so that neighbours on every standard level's wheel (including the wrap-around) differ.
const INTERVAL_DEFS: Array<[string, string, string, number, number]> = [
  // id, short, name, semitones, colorSlot
  ['m2', 'm2', 'Minor 2nd', 1, 0],
  ['M2', 'M2', 'Major 2nd', 2, 3],
  ['m3', 'm3', 'Minor 3rd', 3, 6],
  ['M3', 'M3', 'Major 3rd', 4, 1],
  ['P4', 'P4', 'Perfect 4th', 5, 4],
  ['TT', 'TT', 'Tritone', 6, 7],
  ['P5', 'P5', 'Perfect 5th', 7, 2],
  ['m6', 'm6', 'Minor 6th', 8, 5],
  ['M6', 'M6', 'Major 6th', 9, 0],
  ['m7', 'm7', 'Minor 7th', 10, 3],
  ['M7', 'M7', 'Major 7th', 11, 6],
  ['P8', 'P8', 'Octave', 12, 4],
  ['m9', 'm9', 'Minor 9th', 13, 1],
  ['M9', 'M9', 'Major 9th', 14, 7],
];

const CHORD_DEFS: Array<[string, string, string, number[], number]> = [
  ['maj', 'maj', 'Major', [0, 4, 7], 0],
  ['min', 'min', 'Minor', [0, 3, 7], 4],
  ['dim', 'dim', 'Diminished', [0, 3, 6], 2],
  ['aug', 'aug', 'Augmented', [0, 4, 8], 6],
  ['sus2', 'sus2', 'Suspended 2nd', [0, 2, 7], 1],
  ['sus4', 'sus4', 'Suspended 4th', [0, 5, 7], 5],
  ['maj7', 'maj7', 'Major 7th', [0, 4, 7, 11], 3],
  ['dom7', '7', 'Dominant 7th', [0, 4, 7, 10], 7],
  ['min7', 'm7', 'Minor 7th', [0, 3, 7, 10], 1],
  ['m7b5', 'ø7', 'Half-diminished 7th', [0, 3, 6, 10], 4],
  ['dim7', '°7', 'Diminished 7th', [0, 3, 6, 9], 0],
  ['mMaj7', 'mΔ7', 'Minor-major 7th', [0, 3, 7, 11], 6],
];

export const ITEMS: ItemDef[] = [
  ...INTERVAL_DEFS.map(([id, short, name, n, colorSlot]): ItemDef => ({
    id, section: 'intervals', name, short, semitones: [0, n], colorSlot,
  })),
  ...CHORD_DEFS.map(([id, short, name, semitones, colorSlot]): ItemDef => ({
    id, section: 'chords', name, short, semitones, colorSlot,
  })),
];

const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export function getItem(id: string): ItemDef | undefined { return BY_ID.get(id); }
export function itemsFor(section: SectionId): ItemDef[] { return ITEMS.filter((i) => i.section === section); }

/** Letter-name offsets of each stack note, one entry per spelling alternative (only the tritone has two). */
const LETTER_OFFSETS: Record<string, number[][]> = {
  m2: [[0, 1]], M2: [[0, 1]], m3: [[0, 2]], M3: [[0, 2]], P4: [[0, 3]],
  TT: [[0, 3], [0, 4]],                       // augmented 4th or diminished 5th
  P5: [[0, 4]], m6: [[0, 5]], M6: [[0, 5]], m7: [[0, 6]], M7: [[0, 6]], P8: [[0, 7]], m9: [[0, 8]], M9: [[0, 8]],
  maj: [[0, 2, 4]], min: [[0, 2, 4]], dim: [[0, 2, 4]], aug: [[0, 2, 4]],
  sus2: [[0, 1, 4]], sus4: [[0, 3, 4]],
  maj7: [[0, 2, 4, 6]], dom7: [[0, 2, 4, 6]], min7: [[0, 2, 4, 6]], m7b5: [[0, 2, 4, 6]], dim7: [[0, 2, 4, 6]], mMaj7: [[0, 2, 4, 6]],
};

export interface TonicSpelling { step: Step; alter: -1 | 0 | 1; pc: number; name: string }

const ACC: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };
export function accidentalGlyph(alter: number): string { return ACC[alter] ?? ''; }

function tonic(step: Step, alter: -1 | 0 | 1): TonicSpelling {
  const pc = (((STEP_PC[STEPS.indexOf(step)] + alter) % 12) + 12) % 12;
  return { step, alter, pc, name: step + accidentalGlyph(alter) };
}

/** Tonic spellings per pitch class: the common choice first, then the enharmonic alternative(s). */
export const TONIC_SPELLINGS: TonicSpelling[][] = [
  [tonic('C', 0), tonic('B', 1)],
  [tonic('D', -1), tonic('C', 1)],
  [tonic('D', 0)],
  [tonic('E', -1), tonic('D', 1)],
  [tonic('E', 0), tonic('F', -1)],
  [tonic('F', 0), tonic('E', 1)],
  [tonic('F', 1), tonic('G', -1)],
  [tonic('G', 0)],
  [tonic('A', -1), tonic('G', 1)],
  [tonic('A', 0)],
  [tonic('B', -1), tonic('A', 1)],
  [tonic('B', 0), tonic('C', -1)],
];

/** One note of a stack with its spelling relative to the root, independent of octave. */
export interface StackNote { stepIndex: number; alter: number; semis: number; letterOffset: number }
export interface Spelling { tonic: TonicSpelling; stack: StackNote[] }

function spellStackWith(t: TonicSpelling, offsets: number[], semitones: number[]): StackNote[] {
  const base = STEPS.indexOf(t.step);
  return semitones.map((semis, k) => {
    const stepIndex = (base + offsets[k]) % 7;
    let a = ((((t.pc + semis) - STEP_PC[stepIndex]) % 12) + 12) % 12;
    if (a > 6) a -= 12;
    return { stepIndex, alter: a, semis, letterOffset: offsets[k] };
  });
}

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** Best spelling of an item above a tonic pitch class (see file header for the rules). */
export function chooseSpelling(item: ItemDef, pc: number): Spelling {
  const p = ((pc % 12) + 12) % 12;
  const alts = LETTER_OFFSETS[item.id] ?? [item.semitones.map((_, k) => k)];
  let best: { score: number[]; sp: Spelling } | undefined;
  TONIC_SPELLINGS[p].forEach((t, ti) => {
    alts.forEach((offs, ai) => {
      const stack = spellStackWith(t, offs, item.semitones);
      const doubles = stack.filter((n) => Math.abs(n.alter) > 1).length;
      const sum = stack.reduce((s, n) => s + Math.abs(n.alter), 0);
      // tie-break between aug 4th (first alternative) and dim 5th: aug 4th for natural/sharp tonics, dim 5th for flat ones
      const pref = t.alter < 0 ? 1 - ai : ai;
      const score = [doubles, ti, sum, pref];
      if (!best || lexLess(score, best.score)) {
        best = { score, sp: { tonic: t, stack } };
      }
    });
  });
  return best!.sp;
}

/** Spelled notes of a stack at a given root MIDI number (root pitch class must equal the spelling's tonic), ascending.
 *  inversion k moves the lowest k notes up an octave (keeping their spelling). */
export function buildNotes(sp: Spelling, rootMidi: number, inversion = 0): SpelledNote[] {
  const notes = sp.stack.map((n, k) => {
    const up = k < inversion ? 12 : 0;
    const midi = rootMidi + n.semis + up;
    const step = STEPS[n.stepIndex];
    const octave = (midi - STEP_PC[n.stepIndex] - n.alter) / 12 - 1;
    return { step, alter: n.alter as SpelledNote['alter'], octave, midi };
  });
  return notes.sort((a, b) => a.midi - b.midi);
}

/** 'E♭4', 'F♯3'. */
export function formatNote(n: SpelledNote): string { return n.step + accidentalGlyph(n.alter) + n.octave; }
/** 'E♭' (no octave). */
export function formatPitchClass(n: Pick<SpelledNote, 'step' | 'alter'>): string { return n.step + accidentalGlyph(n.alter); }
/** Name of the default spelling of a pitch class: 0 → 'C', 6 → 'F♯'. */
export function pitchClassName(pc: number): string { return TONIC_SPELLINGS[((pc % 12) + 12) % 12][0].name; }
