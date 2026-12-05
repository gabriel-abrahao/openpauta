/**
 * Ear trainer: shared contracts. Every module under src/ear/ and src/ui/ear/ codes against these types, so the
 * pieces can be built in parallel and wired together later. Change a type here only together with its users.
 *
 * Module ownership (file -> what it exports):
 *   src/ear/theory.ts     intervals/chords definitions, note spelling, MIDI helpers
 *   src/ear/levels.ts     SECTIONS, LEVELS, custom level helpers
 *   src/ear/generator.ts  createGenerator(): QuestionGenerator (key memory 33 % / question bag)
 *   src/ear/audio.ts      EarAudio: play a Question with piano or guitar (alphaTab synth or fallback)
 *   src/ear/sheet.ts      EarSheet: blank staff that reveals the played notes (alphaTab renderer)
 *   src/ear/settings.ts   loadSettings / saveSettings / DEFAULT_SETTINGS
 *   src/ear/progress.ts   saveResult / getSummary / compareToLast (Dexie kv table, included in backups)
 *   src/ui/ear/*          wheel, session screen, home screen, results, options sheet, custom chooser
 */

export type SectionId = 'intervals' | 'chords' | 'sheet' | 'sheet-rhythm' | 'progressions';   // 'sheet' / 'sheet-rhythm': sheet trainer (src/sheettrainer), keys 'sheet:3' / 'sheet-rhythm:3'; 'progressions': src/ear/progressions, keys 'progressions:3'
export type InstrumentId = 'piano' | 'guitar';

/** One answer the user can pick: an interval or a chord quality. */
export interface ItemDef {
  id: string;                 // stable id, e.g. 'm3', 'M3', 'P5', 'TT', 'M9' | 'maj', 'min', 'dim', 'aug', 'sus2', 'maj7', 'dom7', ...
  section: SectionId;
  name: string;               // 'Minor 3rd', 'Dominant 7th'
  short: string;              // 'm3', '7'  (wheel label on crowded wheels)
  /** Semitones above the lowest note. Interval: [0, n]. Chord: stack in root position, e.g. major triad [0,4,7]. */
  semitones: number[];
  /** Rough pitch-class colour slot 0..7 into the voice palette (src/ui/voiceColors.ts) for the wedge tint. */
  colorSlot: number;
}

/** A chapter: a set of items. Always selectable; progress is tracked per chapter key. */
export interface LevelDef {
  id: string;                 // 'intervals-1' … ; custom chapters use CUSTOM_ID
  section: SectionId;
  title: string;              // 'Thirds and octaves'
  blurb: string;              // one line under the title
  itemIds: string[];          // answers on the wheel, in wheel order (clockwise from the top)
  custom?: boolean;
}
export const CUSTOM_ID = 'custom';

/** A pitch with an explicit spelling so the sheet shows C#4 vs Db4 correctly. */
export interface SpelledNote {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  alter: -2 | -1 | 0 | 1 | 2;
  octave: number;             // scientific pitch notation, C4 = middle C
  midi: number;               // sounding MIDI number
}

export type IntervalPlay = 'ascending' | 'descending' | 'together' | 'mixed';   // 'mixed' = random per question
export type ChordPlay = 'block' | 'arpeggio' | 'both';                            // 'both' = arpeggio, then block
export type PlayStyle = 'ascending' | 'descending' | 'together' | 'block' | 'arpeggio' | 'arpeggio+block';

/** One exercise. Pure data: no audio, no DOM. */
export interface Question {
  index: number;              // 0-based within the session
  section: SectionId;
  itemId: string;             // the right answer
  keyTonic: number;           // pitch class 0..11 of the question's "key" (lowest note / chord root)
  keyName: string;            // 'F♯', 'B♭' (spelling used for the question)
  notes: SpelledNote[];       // in SOUNDING order for the chosen PlayStyle (lowest→highest for ascending/block)
  style: PlayStyle;
  inversion: number;          // 0 = root position (chords only; always 0 for intervals)
}

export interface QuestionGenerator {
  /** Next question. Uses the key memory rule: sameKeyChance (default 0.33) same tonic as previous, else any other of the 11. */
  next(): Question;
}

export type WheelLabels = 'short' | 'full';
export type Register = 'low' | 'middle' | 'high';

export interface EarSettings {
  exerciseCount: number;      // per chapter, default 10 (5..50)
  tempoBpm: number;           // default 72 (40..160): note length = one beat; arpeggios one note per beat
  instrument: InstrumentId;   // 'piano' | 'guitar'
  intervalPlay: IntervalPlay; // default 'ascending'
  chordPlay: ChordPlay;       // default 'block'
  inversions: boolean;        // chords: random inversions (answer is still the quality). default false
  register: Register;         // default 'middle'
  sameKeyChance: number;      // default 0.33
  wheelLabels: WheelLabels;   // default 'short' when > 8 items else 'full' is chosen automatically: this is the user's override: 'auto' not needed
  autoAdvance: boolean;       // jump to the next question ~1.5 s after a correct answer. default false
  vibrate: boolean;           // navigator.vibrate on wrong answers. default true
  hideSheet: boolean;         // pure ear training: never show the staff. default false
}

/** Key of a chapter in the progress store: 'intervals:3', 'chords:custom:M3,P5,m3' (custom = sorted item ids). */
export type ExerciseKey = string;

export interface Mistake { asked: string; answered: string }   // item ids

export interface SessionResult {
  key: ExerciseKey;
  date: string;               // ISO
  correct: number;
  total: number;
  mistakes: Mistake[];
}

export interface ProgressSummary {
  key: ExerciseKey;
  attempts: number;
  last?: SessionResult;
  best?: { correct: number; total: number; percent: number };
  recent: SessionResult[];    // newest first, max 20
  stars: 0 | 1 | 2 | 3;       // from best percent: >=60 1, >=80 2, 100 3
}

export interface Comparison {
  kind: 'first' | 'better' | 'worse' | 'same';
  deltaPercent: number;       // this − last, in percentage points (0 for 'first')
  previous?: SessionResult;
  isBest: boolean;            // new personal best
}

/** Audio engine. play() resolves when the sound has finished (or was stopped). */
export interface EarAudio {
  /** Load sounds for the instrument; safe to call repeatedly; resolves when playable. Must not block the UI. */
  preload(instrument: InstrumentId): Promise<void>;
  play(q: Question, s: Pick<EarSettings, 'instrument' | 'tempoBpm'>): Promise<void>;
  stop(): void;
  destroy(): void;
}

/** The sheet at the bottom of the session screen. */
export interface EarSheet {
  /** Blank staff (clef only) — what the user sees while answering. */
  clear(): void;
  /** Reveal the notes with their names and a caption (e.g. 'Minor 3rd, up'). */
  reveal(q: Question, caption: string): void;
  destroy(): void;
}
export type EarSheetFactory = (host: HTMLElement) => EarSheet;

/** One wedge on the wheel. */
export interface WheelItem { id: string; label: string; short: string; colorSlot: number }
export type WedgeState = 'idle' | 'right' | 'wrong' | 'missed' | 'dim';   // 'missed' = the right answer after a wrong pick
