/** Sheet trainer: pitch helpers (spelling, staff positions, keyboard range). Pure functions. */
import type { SpelledNote } from '../ear/types';
import type { Alter, Clef, Exercise } from './model';
import { diaOf } from './model';

export type Step = SpelledNote['step'];
export const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const STEP_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER: Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER: Step[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

/** A note from its staff position (octave*7 + letter index) and alteration. */
export function spell(dia: number, alter: Alter = 0): SpelledNote {
  const octave = Math.floor(dia / 7);
  const i = ((dia % 7) + 7) % 7;
  return { step: STEPS[i], alter, octave, midi: 12 * (octave + 1) + STEP_PC[i] + alter };
}

/** Alteration of each letter under a key signature (fifths > 0 sharps, < 0 flats). */
export function keySigAlters(fifths = 0): Record<Step, Alter> {
  const out: Record<Step, Alter> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (fifths > 0) for (const s of SHARP_ORDER.slice(0, Math.min(7, fifths))) out[s] = 1;
  if (fifths < 0) for (const s of FLAT_ORDER.slice(0, Math.min(7, -fifths))) out[s] = -1;
  return out;
}

/** The letters carrying an accidental in the key signature, in drawing order. */
export function keySigSteps(fifths = 0): Step[] {
  return fifths > 0 ? SHARP_ORDER.slice(0, Math.min(7, fifths)) : fifths < 0 ? FLAT_ORDER.slice(0, Math.min(7, -fifths)) : [];
}

/** Staff position (dia) where each key-signature accidental is drawn, in drawing order. */
export function keySigPositions(fifths: number, clef: Clef): number[] {
  // Treble: sharps F5 C5 G5 D5 A4 E5 B4; flats B4 E5 A4 D5 G4 C5 F4. Bass: the same pattern two octaves lower.
  const treble = fifths > 0 ? [38, 35, 39, 36, 33, 37, 34] : [34, 37, 33, 36, 32, 35, 31];
  const arr = clef === 'treble' ? treble : treble.map((d) => d - 14);
  return arr.slice(0, Math.min(7, Math.abs(fifths)));
}

const ACC = ['𝄫', '♭', '', '♯', '𝄪'];
export const accGlyph = (alter: number): string => ACC[alter + 2] ?? '';
/** 'C♯4' (octave included by default). */
export const noteName = (n: SpelledNote, octave = true): string => `${n.step}${accGlyph(n.alter)}${octave ? n.octave : ''}`;
/** ASCII id used in the progress store: 'C#4', 'Bb3'. */
export const noteId = (n: SpelledNote): string => `${n.step}${n.alter > 0 ? '#'.repeat(n.alter) : 'b'.repeat(-n.alter)}${n.octave}`;
/** Name of a MIDI key by its common (sharp) spelling, for mistakes on keys that are not in the exercise. */
export function midiName(midi: number): string {
  const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}
export const isBlack = (midi: number): boolean => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);

/** Diatonic position of the bottom staff line: treble E4, bass G2. */
export const bottomLineDia = (clef: Clef): number => (clef === 'treble' ? 30 : 18);

/** True for a note drawn on a ledger line (or beyond) above or below the five-line staff. */
export function needsLedger(dia: number, clef: Clef): boolean {
  const b = bottomLineDia(clef);
  return dia <= b - 2 || dia >= b + 10;
}

/** White-key index (C-1 = 0) of the white key at or below a MIDI note. */
const whiteIndexOf = (midi: number): number => {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12);
  const w = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][pc];
  return oct * 7 + w;
};
const WHITE_PC = [0, 2, 4, 5, 7, 9, 11];
export const whiteToMidi = (w: number): number => 12 * Math.floor(w / 7) + WHITE_PC[((w % 7) + 7) % 7];

export interface KeyboardRange { firstWhite: number; lastWhite: number }

/**
 * The keys to show for an exercise: from the C at or below (lowest note - 1 white key) to the B at or above
 * (highest note + 1 white key), and at least one octave plus one key (8 white keys) so the board never looks cramped.
 */
export function keyboardRange(ex: Exercise): KeyboardRange {
  const midis = ex.events.flatMap((e) => e.notes.map((n) => n.midi));
  const lo = Math.min(...midis);
  const hi = Math.max(...midis);
  let first = whiteIndexOf(lo) - 1;
  let last = whiteIndexOf(hi) + 1;
  first = Math.floor(first / 7) * 7;           // down to a C
  last = Math.ceil((last + 1) / 7) * 7 - 1;    // up to a B
  while (last - first + 1 < 8) last += 7;
  return { firstWhite: Math.max(0, first), lastWhite: Math.min(74, last) };
}

export { diaOf };
