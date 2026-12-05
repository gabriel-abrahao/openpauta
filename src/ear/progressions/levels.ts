/** Chord progression trainer: the chapters. All always open; progress key 'progressions:N' / 'progressions:custom:<ids>'. */
import { NUMERALS, canonicalIds, getNumeral } from './theory';
import type { Idiom, ModeChoice, ProgLevel } from './types';

export const PROG_SECTION = 'progressions' as const;
export const PROG_CUSTOM_ID = 'custom';
export const MIN_LEN = 2;
export const MAX_LEN = 6;

const idioms = (mode: ModeChoice, ...lines: string[]): Idiom[] => lines.map((l) => ({ mode, ids: l.trim().split(/\s+/) }));

interface Spec { n: number; title: string; blurb: string; mode: ModeChoice; ids: string; lengths: number[]; idioms: Idiom[]; first?: boolean }

const SPECS: Spec[] = [
  {
    n: 1, title: 'I, IV, V', blurb: 'The three pillars of a major key.', mode: 'major', ids: 'I IV V', lengths: [3, 4], first: true,
    idioms: idioms('major', 'I IV V', 'I V IV', 'I IV I', 'I V I', 'I IV V I', 'I V IV I', 'I IV I V', 'I V I IV', 'I IV V IV', 'I V IV V'),
  },
  {
    n: 2, title: 'Pop progressions', blurb: 'Add vi and ii: I–V–vi–IV and friends.', mode: 'major', ids: 'I ii IV V vi', lengths: [4], first: true,
    idioms: idioms('major', 'ii V I', 'I vi IV V', 'I V vi IV', 'I vi ii V', 'I IV vi V', 'ii V I vi', 'vi IV I V', 'I ii V I', 'I IV ii V', 'vi ii V I', 'I V IV V', 'IV V vi IV', 'I vi IV I'),
  },
  {
    n: 3, title: 'Every diatonic chord', blurb: 'Add iii and vii°.', mode: 'major', ids: 'I ii iii IV V vi viio', lengths: [4, 5],
    idioms: idioms('major', 'I iii IV V', 'I vi iii IV', 'I V vi iii', 'I iii vi IV', 'IV viio iii vi', 'I V vi iii IV', 'I IV viio iii vi', 'I iii IV V I', 'I vi IV viio I', 'vi iii IV I', 'I viio vi IV V'),
  },
  {
    n: 4, title: 'Minor keys', blurb: 'i, iv, v and the major chords on the natural minor scale.', mode: 'minor', ids: 'i iv v V bIII bVI bVII', lengths: [4],
    idioms: idioms('minor', 'i bVII bVI V', 'i bVI bVII i', 'i iv V i', 'i iv v i', 'i bVI bIII bVII', 'i bVII bVI bVII', 'i bIII bVII iv', 'i v bVI iv', 'i iv bVII bIII', 'i bVI iv V', 'i bVII i V', 'i bIII bVII bVI i'),
  },
  {
    n: 5, title: 'Relative keys', blurb: 'vi is the relative minor of I, III the relative major of i.', mode: 'both', ids: 'I ii IV V vi i iv bIII bVI bVII', lengths: [4],
    idioms: [
      ...idioms('major', 'I vi', 'I vi IV V', 'vi IV I V', 'I vi ii V', 'vi V IV V', 'IV I V vi', 'I V vi IV', 'vi ii V I', 'I vi V IV', 'vi IV I vi', 'I IV vi V'),
      ...idioms('minor', 'i bIII bVII bVI', 'i bVI bIII bVII', 'bIII bVII i bVI', 'i bVII bVI bIII', 'bVI bVII bIII i', 'i bIII iv V', 'bIII iv i V', 'i bVI bIII iv', 'bIII bVII bVI i'),
    ],
  },
  {
    n: 6, title: 'Seventh chords', blurb: 'Imaj7, ii7, V7, vi7 and IVmaj7.', mode: 'major', ids: 'Imaj7 ii7 IVmaj7 V7 vi7', lengths: [4],
    idioms: idioms('major', 'ii7 V7 Imaj7', 'Imaj7 vi7 ii7 V7', 'Imaj7 IVmaj7 ii7 V7', 'vi7 ii7 V7 Imaj7', 'Imaj7 ii7 V7 vi7', 'Imaj7 vi7 IVmaj7 V7', 'Imaj7 IVmaj7 V7 Imaj7', 'ii7 V7 vi7 IVmaj7'),
  },
  {
    n: 7, title: 'Inversions', blurb: 'The same chords with another note in the bass: I6, IV64, V65 ...', mode: 'major', ids: 'I ii6 IV V I6 IV6 V6 I64 IV64 V65 V43', lengths: [4, 5],
    idioms: idioms('major', 'I V6 I6 IV', 'I I6 IV V', 'I IV6 V I', 'I6 IV V I', 'I V65 I IV', 'I V43 I6 IV', 'I IV64 I V', 'I I64 V I', 'IV I64 V I', 'I ii6 V I', 'I6 ii6 V I', 'I IV V6 I', 'I IV I64 V I', 'I IV6 ii6 V I', 'I V43 I6 IV V', 'I IV6 V6 I'),
  },
  {
    n: 8, title: 'Secondary dominants and borrowed chords', blurb: 'V/V, V7/vi and chords borrowed from the minor.', mode: 'major', ids: 'I ii IV V V7 vi V/V V7/V V7/vi V7/ii bVII bVI iv', lengths: [4, 5],
    idioms: idioms('major', 'I V/V V I', 'I V7/V V I', 'I V7/vi vi IV', 'I V7/ii ii V', 'I IV iv I', 'I bVII IV I', 'I bVI bVII I', 'I V/V V7 I', 'I vi V7/V V', 'IV V7/ii ii V I', 'I V7/vi vi ii V', 'I bVII bVI V', 'I iv bVII I', 'I iv V I', 'vi V7/V V I'),
  },
  {
    n: 9, title: 'Everything mixed', blurb: 'Major and minor keys, sevenths, secondary and borrowed chords.', mode: 'both', ids: 'I ii IV V V7 vi i iv bIII bVI bVII V/V', lengths: [4, 5],
    idioms: [
      ...idioms('major', 'I vi IV V7', 'I V/V V I', 'ii V7 I vi', 'I IV iv I', 'I bVII IV V', 'I vi ii V7 I', 'I IV V/V V', 'I bVI bVII I'),
      ...idioms('minor', 'i bVII bVI V', 'i iv V7 i', 'i bVI bIII bVII', 'bIII bVII i V7', 'i iv bVII bIII i', 'i bVI iv V7 i', 'i bVII bVI V/V V'),
    ],
  },
];

export const PROG_LEVELS: ProgLevel[] = SPECS.map((s) => ({
  id: `progressions-${s.n}`, n: s.n, title: s.title, blurb: s.blurb, mode: s.mode,
  itemIds: [...new Set(s.ids.split(' '))].filter((id) => getNumeral(id)), lengths: s.lengths, idioms: s.idioms, key: `progressions:${s.n}`,
  firstGivenDefault: !!s.first,
}));

export function getProgLevel(n: number): ProgLevel | undefined { return PROG_LEVELS.find((l) => l.n === n); }

export interface ProgCustomConfig { ids: string[]; mode: ModeChoice; length: number }
export const DEFAULT_CUSTOM: ProgCustomConfig = { ids: [], mode: 'major', length: 4 };

export function sanitizeCustomConfig(raw: unknown): ProgCustomConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ProgCustomConfig>;
  const ids = Array.isArray(r.ids) ? canonicalIds(r.ids.filter((x): x is string => typeof x === 'string')) : [];
  const mode: ModeChoice = r.mode === 'minor' || r.mode === 'both' ? r.mode : 'major';
  const length = typeof r.length === 'number' && Number.isFinite(r.length) ? Math.min(MAX_LEN, Math.max(MIN_LEN, Math.round(r.length))) : DEFAULT_CUSTOM.length;
  return { ids, mode, length };
}

/** Chords that make sense in a mode choice ('both': in either mode), catalogue order. */
export function idsForMode(mode: ModeChoice): string[] {
  return NUMERALS.filter((d) => mode === 'both' || d.modes.includes(mode)).map((d) => d.id);
}

export function customProgLevel(cfg: ProgCustomConfig): ProgLevel {
  const c = sanitizeCustomConfig(cfg);
  const ids = c.ids.filter((id) => getNumeral(id));
  return {
    id: `progressions-${PROG_CUSTOM_ID}`, n: 0, custom: true, title: 'Custom', blurb: 'Your own chords, key and length.', mode: c.mode,
    itemIds: ids, lengths: [c.length], idioms: [], key: `progressions:${PROG_CUSTOM_ID}:${ids.join(',')}`, firstGivenDefault: false,
  };
}
