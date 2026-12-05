/** Sheet trainer: sections and levels. All levels are always open; progress keys are 'sheet:<n>' and 'sheet:custom:<cfg>'. */
import type { Clef, CustomConfig, CustomRange, LevelSpec, SheetLevel } from './model';

export const SHEET_SECTION = { id: 'sheet' as const, title: 'Sheet reading', blurb: 'Read the notes and play them on the keyboard.' };
export const SHEET_CUSTOM_ID = 'sheet-custom';

const T = (lo: number, hi: number): [number, number][] => [[lo, hi]];
// Diatonic positions: C4 = 28, E4 = 30, G4 = 32, C5 = 35, F5 = 38, A5 = 40, C6 = 42; C3 = 21, G2 = 18, A3 = 26, F3 = 24.
const L = (n: number, title: string, blurb: string, spec: LevelSpec): SheetLevel =>
  ({ id: `sheet-${n}`, n, title, blurb, key: `sheet:${n}`, spec });

export const LEVELS: SheetLevel[] = [
  L(1, 'C D E', 'Three white keys around middle C.', { clefs: ['treble'], ranges: { treble: T(28, 30) }, accidentalChance: 0, len: [1, 2] }),
  L(2, 'Five fingers', 'C to G, one hand position.', { clefs: ['treble'], ranges: { treble: T(28, 32) }, accidentalChance: 0, len: [2, 3] }),
  L(3, 'Whole octave', 'C4 to C5 on the treble staff.', { clefs: ['treble'], ranges: { treble: T(28, 35) }, accidentalChance: 0, len: [2, 4] }),
  L(4, 'Ledger lines', 'Notes above and below the staff.', { clefs: ['treble'], ranges: { treble: [[24, 28], [39, 42]] }, accidentalChance: 0, len: [2, 4], needLedger: true }),
  L(5, 'Sharps and flats', 'Black keys, no key signature.', { clefs: ['treble'], ranges: { treble: T(28, 35) }, accidentalChance: 0.5, forceAccidental: true, len: [2, 4] }),
  L(6, 'Bass clef', 'The left-hand staff, C3 to C4.', { clefs: ['bass'], ranges: { bass: T(21, 28) }, accidentalChance: 0, len: [2, 4] }),
  L(7, 'Both clefs', 'Treble and bass, a few accidentals.', { clefs: ['treble', 'bass'], ranges: { treble: T(28, 37), bass: T(19, 28) }, accidentalChance: 0.2, len: [3, 5] }),
  L(8, 'Key signatures', 'Up to four sharps or flats.', { clefs: ['treble', 'bass'], ranges: { treble: T(28, 35), bass: T(21, 28) }, accidentalChance: 0, keySigs: [1, -1, 2, -2, 3, -3, 4, -4], len: [3, 5] }),
  L(9, 'Two notes together', 'Intervals pressed at the same time.', { clefs: ['treble', 'bass'], ranges: { treble: T(28, 37), bass: T(19, 28) }, accidentalChance: 0, len: [2, 3], chordWeights: [0, 1, 0] }),
  L(10, 'Three-note chords', 'Triads, some turned around.', { clefs: ['treble', 'bass'], ranges: { treble: T(28, 38), bass: T(19, 29) }, accidentalChance: 0, len: [2, 3], chordWeights: [0, 0, 1], inversionChance: 0.4 }),
];

export function getLevel(n: number): SheetLevel | undefined { return LEVELS.find((l) => l.n === n); }

export const DEFAULT_CUSTOM: CustomConfig = { clef: 'treble', range: 'octave', accidentals: false, notes: 3, chords: false };

const RANGES: Record<CustomRange, Record<Clef, [number, number]>> = {
  five: { treble: [28, 32], bass: [21, 25] },
  octave: { treble: [28, 35], bass: [21, 28] },
  staff: { treble: [30, 39], bass: [18, 27] },
  wide: { treble: [26, 42], bass: [16, 29] },
};
export const RANGE_LABEL: Record<CustomRange, string> = { five: 'Five notes', octave: 'One octave', staff: 'The staff', wide: 'Wide, with ledger lines' };

export function sanitizeCustom(raw: unknown): CustomConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_CUSTOM;
  const n = typeof r.notes === 'number' && Number.isFinite(r.notes) ? Math.min(6, Math.max(1, Math.round(r.notes))) : d.notes;
  return {
    clef: r.clef === 'bass' || r.clef === 'both' || r.clef === 'treble' ? r.clef : d.clef,
    range: r.range === 'five' || r.range === 'staff' || r.range === 'wide' || r.range === 'octave' ? r.range : d.range,
    accidentals: typeof r.accidentals === 'boolean' ? r.accidentals : d.accidentals,
    notes: n,
    chords: typeof r.chords === 'boolean' ? r.chords : d.chords,
  };
}

/** The custom chapter; its key encodes the config so each combination keeps its own progress: 'sheet:custom:both-octave-a1-n4-c0'. */
export function customLevel(cfg: CustomConfig): SheetLevel {
  const c = sanitizeCustom(cfg);
  const clefs: Clef[] = c.clef === 'both' ? ['treble', 'bass'] : [c.clef];
  const ranges: LevelSpec['ranges'] = {};
  for (const k of clefs) ranges[k] = [RANGES[c.range][k]];
  return {
    id: SHEET_CUSTOM_ID, n: 0, title: 'Custom', blurb: 'Your own mix.', custom: c,
    key: `sheet:custom:${c.clef}-${c.range}-a${c.accidentals ? 1 : 0}-n${c.notes}-c${c.chords ? 1 : 0}`,
    spec: { clefs, ranges, accidentalChance: c.accidentals ? 0.3 : 0, len: [c.notes, c.notes], ...(c.chords ? { chordWeights: [4, 3, 3] as [number, number, number], inversionChance: 0.3 } : {}) },
  };
}
