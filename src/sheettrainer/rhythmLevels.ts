/**
 * Sheet trainer, rhythm chapters ('sheet-rhythm'): the nine levels and the Custom chapter. Always all open; progress keys
 * 'sheet-rhythm:<n>' and 'sheet-rhythm:custom:<config>'.
 *
 * TOLERANCE TABLE (one place). A press is on time when its distance from the note's exact time, after the constant
 * offset compensation of the judge (see rhythmJudge.ts), is at most
 *     tolerance(ms) = clamp(fraction(tier) * msPerBeat, 70, 250)      and never more than half the gap to a neighbour note.
 *
 *   level  content                       tier  fraction of a beat
 *   1-2    quarters / halves, wholes      1-2   45 %
 *   3-4    + eighths / + rests            3-4   35 %
 *   5-6    + dots, ties / + sixteenths    5-6   28 %
 *   7-9    triplets / syncopation / meters 7-9  22 %
 *   (at 66 BPM, one beat = 909 ms: L1-2 = 250 ms (capped), L3-4 = 250, L5-6 = 250, L7-9 = 200 ms; at 100 BPM, L7-9 = 132 ms.)
 */
import type { MeterId, RhythmCustomConfig, RhythmSpec, SheetLevel } from './model';

export const SHEET_RHYTHM_SECTION = { id: 'sheet-rhythm' as const, title: 'Rhythm reading', blurb: 'Read the rhythm and play the keys at the right time.' };
export const SHEET_RHYTHM_CUSTOM_ID = 'sheet-rhythm-custom';

/** Fraction of a beat that counts as on time, per tier 1..9. */
export const RHYTHM_TOLERANCE = [0, 0.45, 0.45, 0.35, 0.35, 0.28, 0.28, 0.22, 0.22, 0.22];
export const TOL_MIN_MS = 70;
export const TOL_MAX_MS = 250;
export const toleranceMs = (tier: number, msPerBeat: number): number =>
  Math.min(TOL_MAX_MS, Math.max(TOL_MIN_MS, (RHYTHM_TOLERANCE[Math.min(9, Math.max(1, tier))]) * msPerBeat));

export const DEFAULT_BPM = 66;
export const BPM_RANGE: [number, number] = [40, 120];

const PLACEHOLDER = { clefs: ['treble' as const], ranges: { treble: [[28, 32]] as [number, number][] }, accidentalChance: 0, len: [2, 4] as [number, number] };
const R = (n: number, title: string, blurb: string, rhythm: RhythmSpec): SheetLevel =>
  ({ id: `sheet-rhythm-${n}`, n, title, blurb, key: `sheet-rhythm:${n}`, spec: PLACEHOLDER, rhythm });
const M44: MeterId[] = ['4/4'];
const BASE = ['q', 'h', 'w', 'ee', 'qr', 'hr', 'er', 'qde', 'hd'];

export const RHYTHM_LEVELS: SheetLevel[] = [
  R(1, 'Quarter notes', 'Four steady beats to a bar.', { bars: [1, 2], meters: M44, units: ['q'], tier: 1 }),
  R(2, 'Halves and wholes', 'Longer notes: hold them for their length.', { bars: [2, 2], meters: M44, units: ['q', 'h', 'w'], tier: 2 }),
  R(3, 'Eighth notes', 'Two to a beat.', { bars: [2, 2], meters: M44, units: ['q', 'h', 'ee'], tier: 3 }),
  R(4, 'Rests', 'Silence counts too: do not play on a rest.', { bars: [2, 3], meters: M44, units: ['q', 'h', 'ee', 'qr', 'hr', 'er'], tier: 4 }),
  R(5, 'Dots and ties', 'Dotted notes, and notes joined by a tie.', { bars: [2, 3], meters: M44, units: ['q', 'h', 'ee', 'qr', 'er', 'qde', 'hd'], need: ['dot', 'tie'], ties: true, tier: 5 }),
  R(6, 'Sixteenths', 'Four to a beat.', { bars: [2, 3], meters: M44, units: ['q', 'h', 'ee', 'qr', 'qde', 'ssss', 'ess', 'sse'], need: ['s'], tier: 6 }),
  R(7, 'Triplets', 'Three notes in the time of two.', { bars: [2, 3], meters: M44, units: ['q', 'h', 'ee', 'qr', 'tr'], need: ['trip'], tier: 7 }),
  R(8, 'Syncopation', 'Off-beat entries and notes across the beat.', { bars: [3, 4], meters: M44, units: ['q', 'h', 'ee', 'qr', 'qde', 'eqe', 'ree'], need: ['sync'], tier: 8 }),
  R(9, 'Other meters', '3/4, 2/4, 6/8 and changing meters.', { bars: [3, 4], meters: ['3/4', '2/4', '6/8'], mixedChance: 0.35, units: [...BASE, 'c3', 'cqe', 'cqd', 'cqdr'], tier: 9 }),
];
export function getRhythmLevel(n: number): SheetLevel | undefined { return RHYTHM_LEVELS.find((l) => l.n === n); }

export const DEFAULT_RHYTHM_CUSTOM: RhythmCustomConfig = { values: 'he', triplets: false, dotted: false, ties: false, rests: false, meter: '4/4', bars: 2, bpm: DEFAULT_BPM };
export const METER_IDS: MeterId[] = ['4/4', '3/4', '2/4', '6/8'];

export function sanitizeRhythmCustom(raw: unknown): RhythmCustomConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_RHYTHM_CUSTOM;
  const b = (v: unknown, x: boolean) => (typeof v === 'boolean' ? v : x);
  const num = (v: unknown, lo: number, hi: number, x: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : x);
  const values = typeof r.values === 'string' ? ['w', 'h', 'e', 's'].filter((c) => (r.values as string).includes(c)).join('') : d.values;
  return {
    values, triplets: b(r.triplets, d.triplets), dotted: b(r.dotted, d.dotted), ties: b(r.ties, d.ties), rests: b(r.rests, d.rests),
    meter: METER_IDS.includes(r.meter as MeterId) ? (r.meter as MeterId) : d.meter,
    bars: num(r.bars, 1, 4, d.bars), bpm: num(r.bpm, BPM_RANGE[0], BPM_RANGE[1], d.bpm),
  };
}

/** The tolerance tier a custom config falls into: the hardest thing it contains. */
export function customTier(c: RhythmCustomConfig): number {
  let t = 1;
  if (c.values.includes('h') || c.values.includes('w')) t = Math.max(t, 2);
  if (c.values.includes('e')) t = Math.max(t, 3);
  if (c.rests) t = Math.max(t, 4);
  if (c.dotted || c.ties) t = Math.max(t, 5);
  if (c.values.includes('s')) t = Math.max(t, 6);
  if (c.triplets) t = Math.max(t, 7);
  if (c.meter !== '4/4') t = Math.max(t, 9);
  return t;
}

/** The custom chapter; its key encodes the config: 'sheet-rhythm:custom:44-b2-bpm66-whes-t0d0r0i0'. */
export function customRhythmLevel(cfg: RhythmCustomConfig): SheetLevel {
  const c = sanitizeRhythmCustom(cfg);
  const units = ['q'];
  if (c.values.includes('h')) units.push('h');
  if (c.values.includes('w')) units.push('w');
  if (c.values.includes('e')) units.push('ee');
  if (c.values.includes('s')) units.push('ssss', 'ess', 'sse');
  const trip = c.triplets && c.meter !== '6/8';
  if (trip) units.push('tr');
  if (c.dotted) units.push('qde', 'hd');
  if (c.dotted && !c.values.includes('e')) units.push('ee');   // 'dotted quarter + eighth' needs eighths: keep the pair so bars can fill
  if (c.rests) units.push('qr', 'hr', ...(c.values.includes('e') ? ['er'] : []));
  if (c.meter === '6/8') units.push('c3', 'cqe', ...(c.dotted ? ['cqd'] : []), ...(c.rests ? ['cqdr'] : []));
  const need: string[] = [];
  if (trip) need.push('trip');
  return {
    id: SHEET_RHYTHM_CUSTOM_ID, n: 0, title: 'Custom', blurb: 'Your own rhythm mix.', rhythmCustom: c, spec: PLACEHOLDER,
    key: `sheet-rhythm:custom:${c.meter.replace('/', '')}-b${c.bars}-bpm${c.bpm}-${c.values || 'q'}-t${c.triplets ? 1 : 0}d${c.dotted ? 1 : 0}r${c.rests ? 1 : 0}i${c.ties ? 1 : 0}`,
    rhythm: { bars: [c.bars, c.bars], meters: [c.meter], units, ...(need.length ? { need } : {}), ...(c.ties ? { ties: true } : {}), tier: customTier(c) },
  };
}
