/**
 * Sheet trainer (note-reading drill): the content model. Pure data, no DOM, no audio.
 *
 * An Exercise is a short phrase on one staff. Every ExerciseEvent carries its own musical time (startBeat,
 * durationBeats) although the current levels use uniform quarter notes (event i starts on beat i, lasts 1 beat).
 * That is deliberate: a later RHYTHM level only has to generate other durations and plug a different Judge in;
 * the generator, staff renderer and keyboard do not change.
 *
 * ---- Judge / timing design (for the later rhythm trainer) ----
 * A Judge decides whether each key press is right. Today `createJudge()` has timing 'ignore': it only compares the
 * ORDER of events and the PITCHES (a chord event is the SET of its notes, pressed together within CHORD_WINDOW_MS or
 * all held). Each press is still logged with its timestamp (`judge.log`), and the Judge interface already receives
 * `timeMs` in onKeyDown/onKeyUp. A rhythm judge (timing: 'rhythm') can therefore be dropped in with the same
 * interface: it records the time of the first correct press as t0, converts a tempo to ms-per-beat, and compares
 * (press time - t0) with `event.startBeat * msPerBeat` (and key-up times with `durationBeats`), returning
 * 'wrong' (or a graded status) for a press that is off by more than a tolerance. Nothing else needs to change.
 */
import type { SpelledNote } from '../ear/types';

export type Clef = 'treble' | 'bass';
export type Alter = SpelledNote['alter'];

export interface ExerciseEvent {
  /** One note, or several for a chord (any order: the judge treats it as a set). Sorted low to high by the generator. */
  notes: SpelledNote[];
  /** Position in quarter-note beats from the start of the exercise. */
  startBeat: number;
  /** Length in quarter-note beats (always 1 in the pitch levels; any value, triplets included, in rhythm levels). */
  durationBeats: number;
  // ---- rhythm levels only (all optional; absent = a plain quarter note) ----
  /** A rest: `notes` is empty and nothing is expected. */
  rest?: boolean;
  /** Written note value (the dot is separate). */
  value?: NoteValue;
  dots?: 0 | 1;
  /** Part of a triplet (3 in the time of 2): durationBeats is already scaled. */
  tuplet?: boolean;
  /** Tied from the previous event: same pitch, not a new onset (the judge does not expect a press). */
  tieFromPrev?: boolean;
  /** Index of the bar in `Exercise.bars`. */
  bar?: number;
}

export type NoteValue = 'w' | 'h' | 'q' | 'e' | 's';
export interface BarInfo { startBeat: number; beats: number; num: number; den: number; /** draw the time signature here */ showMeter: boolean }

export interface Exercise {
  /** 0-based within the round. */
  index: number;
  clef: Clef;
  /** Key signature as the number of sharps (>0) or flats (<0); undefined or 0 = none. */
  keySig?: number;
  events: ExerciseEvent[];
  /** Rhythm levels: true, with the bars (the events carry their `bar` index). */
  rhythm?: boolean;
  bars?: BarInfo[];
}

export type JudgeStatus = 'correct' | 'wrong' | 'pending';

export interface JudgeResult {
  status: JudgeStatus;
  /** The event this press was judged against (for 'correct': the event that has just been completed). */
  expectedIndex: number;
  /** The event to play next (equals the number of events once the exercise is finished). */
  nextIndex: number;
  /** True once every event is done. */
  done: boolean;
}

export interface PressLogEntry { midi: number; timeMs: number; eventIndex: number; status: JudgeStatus }

export interface Judge {
  /** 'ignore' = only order and pitch are judged. Reserved: 'rhythm'. */
  readonly timing: 'ignore' | 'rhythm';
  /** Index of the event the user has to play now. */
  readonly expectedIndex: number;
  readonly done: boolean;
  /** Every press with its time stamp, for later timing analysis. */
  readonly log: readonly PressLogEntry[];
  onKeyDown(midi: number, timeMs: number): JudgeResult;
  onKeyUp(midi: number, timeMs: number): void;
  reset(): void;
}

/** The staff position of a note: octave * 7 + letter index (C0 = 0, middle C = 28). */
export const diaOf = (n: SpelledNote): number => n.octave * 7 + ['C', 'D', 'E', 'F', 'G', 'A', 'B'].indexOf(n.step);

/** A level (chapter): how its exercises are generated. */
export interface LevelSpec {
  clefs: Clef[];
  /** Per clef: clusters of diatonic positions [lo, hi] (inclusive); one cluster is chosen per exercise. */
  ranges: Partial<Record<Clef, [number, number][]>>;
  /** Chance that a note carries an accidental (no key signature). */
  accidentalChance: number;
  /** At least one accidental per exercise (levels that teach them). */
  forceAccidental?: boolean;
  /** Key signature pool (fifths); empty/undefined = none. Notes are then diatonic to the key. */
  keySigs?: number[];
  /** Number of events [min, max]. */
  len: [number, number];
  /** Relative weights of events with 1, 2 and 3 notes. Default: single notes only. */
  chordWeights?: [number, number, number];
  /** Chance that a three-note chord is an inversion. */
  inversionChance?: number;
  /** Require at least one note on a ledger line (ledger levels). */
  needLedger?: boolean;
}

export interface SheetLevel {
  /** 'sheet-3' | 'sheet-custom' */
  id: string;
  n: number;                  // 1..10, 0 for custom
  title: string;
  blurb: string;
  /** Progress key: 'sheet:3' | 'sheet:custom:<config>' (see progress.ts ExerciseKey). */
  key: string;
  spec: LevelSpec;
  custom?: CustomConfig;
  /** Rhythm chapter: how its rhythm is built (then `spec` is only a placeholder) and the tolerance tier. */
  rhythm?: RhythmSpec;
  rhythmCustom?: RhythmCustomConfig;
}

export type MeterId = '4/4' | '3/4' | '2/4' | '6/8';
export interface RhythmSpec {
  bars: [number, number];
  meters: MeterId[];
  /** Alternate two different meters bar by bar. */
  mixed?: boolean;
  /** Chance that an exercise uses two alternating meters (when `mixed` is not set). */
  mixedChance?: number;
  /** Unit families allowed (see rhythmGenerator.ts). */
  units: string[];
  /** Feature that must occur at least once per exercise: 'dot' | 'tie' | 's' | 'trip' | 'sync'. */
  need?: string[];
  ties?: boolean;
  /** Tolerance tier 1..9 (see rhythmLevels.ts RHYTHM_TOLERANCE). */
  tier: number;
}
export interface RhythmCustomConfig {
  /** Allowed note values besides the quarter (always on): any of 'w','h','e','s'. */
  values: string;
  triplets: boolean;
  dotted: boolean;
  ties: boolean;
  rests: boolean;
  meter: MeterId;
  bars: number;
  bpm: number;
}

export type CustomRange = 'five' | 'octave' | 'staff' | 'wide';
export interface CustomConfig {
  clef: Clef | 'both';
  range: CustomRange;
  accidentals: boolean;
  /** Notes (events) per exercise, 1..6. */
  notes: number;
  chords: boolean;
}
