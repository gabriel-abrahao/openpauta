/**
 * Chord progression trainer: shared contracts (pure data, no DOM). Section id 'progressions' (see ../types.ts SectionId).
 * Progress keys: 'progressions:3' (built-in level 3) and 'progressions:custom:<ids>' (ids sorted in catalogue order).
 */
import type { InstrumentId, Register, SpelledNote, WheelLabels } from '../types';

export type Mode = 'major' | 'minor';
export type Quality = 'maj' | 'min' | 'dim' | 'aug' | 'maj7' | 'dom7' | 'min7' | 'm7b5' | 'dim7';
/** Functional group, used by the random walk: Tonic, tonic Prolongation (iii, vi, III), Subdominant, Dominant, colour (secondary/borrowed). */
export type Fn = 'T' | 'P' | 'S' | 'D' | 'X';
export type NumeralGroup = 'triads' | 'minor' | 'sevenths' | 'inversions' | 'secondary' | 'borrowed';

/** One answer on the wheel: a chord defined relative to the key (independent of key and mode spelling). */
export interface NumeralDef {
  id: string;                 // ascii: 'I', 'vi', 'bVII', 'V7/vi', 'V65', 'viih7' ...
  semis: number;              // root, semitones above the tonic
  degree: number;             // root, letter steps above the tonic letter (0..6)
  quality: Quality;
  inversion: 0 | 1 | 2 | 3;
  modes: Mode[];              // keys in which this chord is a sensible question
  fn: Fn;
  name: string;               // wheel hint: 'Dominant', 'Relative minor'
  group: NumeralGroup;
  colorSlot: number;          // wheel tint 0..7
  /** Secondary dominants: the id of the chord they point at ('V/V' -> 'V'). */
  of?: string;
  /** Relative-key concept: 'minor' (vi) or 'major' (III in minor). */
  relative?: Mode;
  /** Name when the key is minor (e.g. ♭III: 'Relative major'). */
  nameMinor?: string;
}

/** The pieces of a Roman numeral so that views can draw it as text or as HTML with stacked figures. */
export interface NumeralParts {
  acc: '' | '♭' | '♯';
  base: string;               // 'I', 'vi', 'V' (case = major/minor)
  mark: '' | '°' | 'ø' | '+';
  fig: string;                // '', '6', '64', '7', 'maj7', '65', '43', '42'
  of?: NumeralParts;          // secondary dominant target ('V7/vi' -> of = vi)
}

export interface LevelStyle { minorFlat: boolean }

export type ModeChoice = Mode | 'both';
export type FirstGiven = 'auto' | 'on' | 'off';
export type VoiceLeading = 'smooth' | 'root';
export type ChordStyle = 'block' | 'arpeggio';

export interface ProgSettings {
  exerciseCount: number;      // 5..50, default 10
  tempoBpm: number;           // 40..160, default 60: one beat = one chord
  chordBeats: 1 | 2;          // beats per chord, default 1
  instrument: InstrumentId;
  chordPlay: ChordStyle;      // block | arpeggio
  playKey: boolean;           // key-establishing cadence before the first question and whenever the key changes
  firstGiven: FirstGiven;     // auto = on for levels 1 and 2
  voiceLeading: VoiceLeading; // smooth | root position
  bassNote: boolean;          // an extra low bass note (sound only)
  register: Register;
  length: number;             // 0 = by level, else 2..6
  minorFlat: boolean;         // minor-key numerals written ♭III ♭VI ♭VII instead of III VI VII
  sameKeyChance: number;      // default 0.33
  wheelLabels: WheelLabels;
  autoAdvance: boolean;
  vibrate: boolean;
  hideSheet: boolean;
}

export interface ProgLevel {
  id: string;                 // 'progressions-1' … 'progressions-custom'
  n: number;                  // 1..9, 0 for custom
  custom?: boolean;
  title: string;
  blurb: string;
  mode: ModeChoice;
  itemIds: string[];          // wheel order
  lengths: number[];          // progression lengths drawn from (grows with level: 3 → 5)
  /** Curated idioms ('I IV V I'), each valid for `mode` (or for the mode named by the entry). */
  idioms: Idiom[];
  key: string;                // progress key
  /** The first chord is given free by default (levels 1 and 2). */
  firstGivenDefault: boolean;
}
export interface Idiom { mode: ModeChoice; ids: string[] }

/** A chord realised in a key: spelled notes, symbol and numeral. */
export interface ProgChord {
  id: string;
  numeral: string;            // plain text with unicode figures: 'V⁷/vi'
  parts: NumeralParts;
  symbol: string;             // 'C', 'Dm7', 'F♯ø7', 'C/E'
  rootName: string;           // 'F♯'
  bassName: string;           // spelling of the bass tone ('E' for C/E)
  notes: SpelledNote[];       // upper voices, ascending, on a treble staff
  bass: number;               // midi of the extra bass note (sounds only if the setting is on)
}

export interface ProgQuestion {
  index: number;
  levelId: string;
  keyTonic: number;           // pitch class
  mode: Mode;
  tonicName: string;          // 'E♭'
  keyName: string;            // 'E♭ major'
  ids: string[];              // the answers, one per slot
  chords: ProgChord[];
  cadence: ProgChord[];       // I–IV–V–I (i–iv–V–i) in the same key
  keyChanged: boolean;        // different key than the previous question: the cadence plays first
}

export interface ProgGenerator { next(): ProgQuestion }
