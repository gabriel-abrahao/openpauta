/**
 * Chord progression trainer: harmony. Pure TypeScript, no DOM.
 *  - NUMERALS: the catalogue of chords relative to a key (diatonic, sevenths, inversions, secondary dominants, borrowed)
 *  - numeralParts / numeralText / numeralHtml: proper Roman numeral notation (case, ° ø +, figures, ♭, /target)
 *  - spellKey / spellChord: key-correct spelling (no double accidentals when avoidable), chord symbols
 *  - voiceChain: close-position voicings on a treble staff, smooth voice leading or root position
 */
import { STEPS, STEP_PC, TONIC_SPELLINGS, accidentalGlyph, type TonicSpelling } from '../theory';
import type { SpelledNote } from '../types';
import { REGISTER_WINDOWS } from '../generator';
import type { Fn, LevelStyle, Mode, NumeralDef, NumeralGroup, NumeralParts, ProgChord, Quality } from './types';
import type { Register } from '../types';

export const QUALITY: Record<Quality, { semis: number[]; upper: boolean; mark: NumeralParts['mark']; seventh: boolean; sym: string }> = {
  maj: { semis: [0, 4, 7], upper: true, mark: '', seventh: false, sym: '' },
  min: { semis: [0, 3, 7], upper: false, mark: '', seventh: false, sym: 'm' },
  dim: { semis: [0, 3, 6], upper: false, mark: '°', seventh: false, sym: '°' },
  aug: { semis: [0, 4, 8], upper: true, mark: '+', seventh: false, sym: '+' },
  maj7: { semis: [0, 4, 7, 11], upper: true, mark: '', seventh: true, sym: 'maj7' },
  dom7: { semis: [0, 4, 7, 10], upper: true, mark: '', seventh: true, sym: '7' },
  min7: { semis: [0, 3, 7, 10], upper: false, mark: '', seventh: true, sym: 'm7' },
  m7b5: { semis: [0, 3, 6, 10], upper: false, mark: 'ø', seventh: true, sym: 'ø7' },
  dim7: { semis: [0, 3, 6, 9], upper: false, mark: '°', seventh: true, sym: '°7' },
};

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const B: Mode[] = ['major', 'minor'];
const MA: Mode[] = ['major'];
const MI: Mode[] = ['minor'];

const FN_SLOT: Record<Fn, number> = { T: 2, P: 1, S: 3, D: 0, X: 4 };

interface Extra { of?: string; relative?: Mode; nameMinor?: string; slot?: number }
function D(id: string, semis: number, degree: number, quality: Quality, inversion: 0 | 1 | 2 | 3, modes: Mode[], fn: Fn, name: string, group: NumeralGroup, x: Extra = {}): NumeralDef {
  return {
    id, semis, degree, quality, inversion, modes, fn, name, group, colorSlot: x.slot ?? FN_SLOT[fn],
    ...(x.of ? { of: x.of } : {}), ...(x.relative ? { relative: x.relative } : {}), ...(x.nameMinor ? { nameMinor: x.nameMinor } : {}),
  } as NumeralDef;
}

/** Catalogue in canonical (wheel) order. */
export const NUMERALS: NumeralDef[] = [
  // major diatonic triads
  D('I', 0, 0, 'maj', 0, MA, 'T', 'Tonic', 'triads'),
  D('ii', 2, 1, 'min', 0, MA, 'S', 'Supertonic', 'triads'),
  D('iii', 4, 2, 'min', 0, MA, 'P', 'Mediant', 'triads'),
  D('IV', 5, 3, 'maj', 0, MA, 'S', 'Subdominant', 'triads'),
  D('V', 7, 4, 'maj', 0, B, 'D', 'Dominant', 'triads'),
  D('vi', 9, 5, 'min', 0, MA, 'P', 'Relative minor', 'triads', { relative: 'minor' }),
  D('viio', 11, 6, 'dim', 0, B, 'D', 'Leading tone', 'triads'),
  // minor
  D('i', 0, 0, 'min', 0, MI, 'T', 'Tonic', 'minor'),
  D('iio', 2, 1, 'dim', 0, MI, 'S', 'Supertonic', 'minor'),
  D('bIII', 3, 2, 'maj', 0, B, 'P', 'Borrowed ♭III', 'minor', { relative: 'major', nameMinor: 'Relative major' }),
  D('iv', 5, 3, 'min', 0, B, 'S', 'Borrowed minor iv', 'minor', { nameMinor: 'Subdominant' }),
  D('v', 7, 4, 'min', 0, MI, 'D', 'Minor dominant', 'minor'),
  D('bVI', 8, 5, 'maj', 0, B, 'S', 'Borrowed ♭VI', 'minor', { nameMinor: 'Submediant' }),
  D('bVII', 10, 6, 'maj', 0, B, 'S', 'Borrowed ♭VII', 'minor', { nameMinor: 'Subtonic' }),
  D('bIIIaug', 3, 2, 'aug', 0, MI, 'P', 'Augmented mediant', 'minor'),
  D('bII', 1, 1, 'maj', 0, B, 'S', 'Neapolitan', 'borrowed'),
  // sevenths, major
  D('Imaj7', 0, 0, 'maj7', 0, MA, 'T', 'Tonic seventh', 'sevenths'),
  D('ii7', 2, 1, 'min7', 0, MA, 'S', 'Supertonic seventh', 'sevenths'),
  D('iii7', 4, 2, 'min7', 0, MA, 'P', 'Mediant seventh', 'sevenths'),
  D('IVmaj7', 5, 3, 'maj7', 0, MA, 'S', 'Subdominant seventh', 'sevenths'),
  D('V7', 7, 4, 'dom7', 0, B, 'D', 'Dominant seventh', 'sevenths'),
  D('vi7', 9, 5, 'min7', 0, MA, 'P', 'Relative minor seventh', 'sevenths', { relative: 'minor' }),
  D('viih7', 11, 6, 'm7b5', 0, MA, 'D', 'Leading-tone seventh', 'sevenths'),
  // sevenths, minor
  D('i7', 0, 0, 'min7', 0, MI, 'T', 'Tonic seventh', 'sevenths'),
  D('iih7', 2, 1, 'm7b5', 0, MI, 'S', 'Supertonic seventh', 'sevenths'),
  D('bIIImaj7', 3, 2, 'maj7', 0, B, 'P', 'Borrowed ♭III seventh', 'sevenths', { relative: 'major', nameMinor: 'Relative major seventh' }),
  D('iv7', 5, 3, 'min7', 0, B, 'S', 'Subdominant seventh', 'sevenths'),
  D('bVImaj7', 8, 5, 'maj7', 0, B, 'S', 'Submediant seventh', 'sevenths'),
  D('bVII7', 10, 6, 'dom7', 0, B, 'S', 'Subtonic seventh', 'sevenths'),
  D('viio7', 11, 6, 'dim7', 0, MI, 'D', 'Leading-tone seventh', 'sevenths'),
  // inversions
  D('I6', 0, 0, 'maj', 1, MA, 'T', 'Tonic, first inversion', 'inversions'),
  D('I64', 0, 0, 'maj', 2, MA, 'T', 'Tonic, second inversion', 'inversions'),
  D('i6', 0, 0, 'min', 1, MI, 'T', 'Tonic, first inversion', 'inversions'),
  D('i64', 0, 0, 'min', 2, MI, 'T', 'Tonic, second inversion', 'inversions'),
  D('ii6', 2, 1, 'min', 1, MA, 'S', 'Supertonic, first inversion', 'inversions'),
  D('ii65', 2, 1, 'min7', 1, MA, 'S', 'Supertonic seventh, first inversion', 'inversions'),
  D('IV6', 5, 3, 'maj', 1, MA, 'S', 'Subdominant, first inversion', 'inversions'),
  D('IV64', 5, 3, 'maj', 2, MA, 'S', 'Subdominant, second inversion', 'inversions'),
  D('iv6', 5, 3, 'min', 1, MI, 'S', 'Subdominant, first inversion', 'inversions'),
  D('V6', 7, 4, 'maj', 1, B, 'D', 'Dominant, first inversion', 'inversions'),
  D('V64', 7, 4, 'maj', 2, B, 'D', 'Dominant, second inversion', 'inversions'),
  D('V65', 7, 4, 'dom7', 1, B, 'D', 'Dominant seventh, first inversion', 'inversions'),
  D('V43', 7, 4, 'dom7', 2, B, 'D', 'Dominant seventh, second inversion', 'inversions'),
  D('V42', 7, 4, 'dom7', 3, B, 'D', 'Dominant seventh, third inversion', 'inversions'),
  D('vi6', 9, 5, 'min', 1, MA, 'P', 'Relative minor, first inversion', 'inversions', { relative: 'minor' }),
  // secondary dominants
  D('V/V', 2, 1, 'maj', 0, B, 'X', 'Dominant of V', 'secondary', { of: 'V' }),
  D('V7/V', 2, 1, 'dom7', 0, B, 'X', 'Dominant seventh of V', 'secondary', { of: 'V' }),
  D('viio/V', 6, 3, 'dim', 0, B, 'X', 'Leading tone of V', 'secondary', { of: 'V' }),
  D('V/ii', 9, 5, 'maj', 0, MA, 'X', 'Dominant of ii', 'secondary', { of: 'ii' }),
  D('V7/ii', 9, 5, 'dom7', 0, MA, 'X', 'Dominant seventh of ii', 'secondary', { of: 'ii' }),
  D('V/iii', 11, 6, 'maj', 0, MA, 'X', 'Dominant of iii', 'secondary', { of: 'iii' }),
  D('V/IV', 0, 0, 'maj', 0, MA, 'X', 'Dominant of IV', 'secondary', { of: 'IV' }),
  D('V7/IV', 0, 0, 'dom7', 0, MA, 'X', 'Dominant seventh of IV', 'secondary', { of: 'IV' }),
  D('V/vi', 4, 2, 'maj', 0, MA, 'X', 'Dominant of vi', 'secondary', { of: 'vi' }),
  D('V7/vi', 4, 2, 'dom7', 0, MA, 'X', 'Dominant seventh of vi', 'secondary', { of: 'vi' }),
  D('V/iv', 0, 0, 'maj', 0, MI, 'X', 'Dominant of iv', 'secondary', { of: 'iv' }),
  D('V7/iv', 0, 0, 'dom7', 0, MI, 'X', 'Dominant seventh of iv', 'secondary', { of: 'iv' }),
  D('V/bIII', 10, 6, 'maj', 0, MI, 'X', 'Dominant of III', 'secondary', { of: 'bIII' }),
  D('V7/bIII', 10, 6, 'dom7', 0, MI, 'X', 'Dominant seventh of III', 'secondary', { of: 'bIII' }),
];

const BY_ID = new Map(NUMERALS.map((n) => [n.id, n]));
export function getNumeral(id: string): NumeralDef | undefined { return BY_ID.get(id); }
export function numeralIds(): string[] { return NUMERALS.map((n) => n.id); }
/** Sort ids into catalogue order (unknown ids dropped, duplicates removed). */
export function canonicalIds(ids: string[]): string[] {
  const set = new Set(ids);
  return NUMERALS.filter((n) => set.has(n.id)).map((n) => n.id);
}

/* ------------------------------------------------------------------ Roman numerals */

/** classical = minor-only levels write III VI VII; flat = the ♭ forms (always used where major keys are involved). */
export function labelStyle(modes: Mode[], minorFlat: boolean): LevelStyle & { classical: boolean } {
  const classical = modes.length > 0 && modes.every((m) => m === 'minor') && !minorFlat;
  return { minorFlat: !classical, classical };
}

function accidentalOf(def: NumeralDef, classical: boolean): NumeralParts['acc'] {
  const alt = def.semis - MAJOR_SCALE[def.degree];
  if (alt === 0) return '';
  if (alt === -1) return classical && (def.degree === 2 || def.degree === 5 || def.degree === 6) ? '' : '♭';
  if (alt === 1) return '♯';
  return alt < 0 ? '♭' : '♯';
}

function figureOf(def: NumeralDef): string {
  const q = QUALITY[def.quality];
  if (!q.seventh) return ['', '6', '64'][def.inversion] ?? '';
  if (def.inversion === 0) return def.quality === 'maj7' ? 'maj7' : '7';
  return ['7', '65', '43', '42'][def.inversion];
}

export function numeralParts(def: NumeralDef, classical = false): NumeralParts {
  const q = QUALITY[def.quality];
  if (def.of) {
    const target = getNumeral(def.of)!;
    const tp = numeralParts(target, classical);
    const dom: NumeralParts = def.quality === 'dim'
      ? { acc: '', base: 'vii', mark: '°', fig: '' }
      : { acc: '', base: 'V', mark: '', fig: def.quality === 'dom7' ? '7' : '' };
    return { ...dom, of: { ...tp, fig: '' } };
  }
  const base = q.upper ? ROMAN[def.degree] : ROMAN[def.degree].toLowerCase();
  return { acc: accidentalOf(def, classical), base, mark: q.mark, fig: figureOf(def) };
}

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
export function figureText(fig: string): string {
  if (!fig) return '';
  if (fig.startsWith('maj')) return 'maj' + [...fig.slice(3)].map((c) => SUP[c] ?? c).join('');
  if (fig.length === 1) return SUP[fig] ?? fig;
  return SUP[fig[0]] + [...fig.slice(1)].map((c) => SUB[c] ?? c).join('');
}

/** Plain text: 'V⁷/vi', 'I⁶₄', '♭VII', 'viiø⁷', 'IVmaj⁷'. */
export function numeralText(p: NumeralParts): string {
  return `${p.acc}${p.base}${p.mark}${figureText(p.fig)}${p.of ? '/' + numeralText(p.of) : ''}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** HTML with real superscripts and stacked inversion figures (the sheet and the answer slots). */
export function numeralHtml(p: NumeralParts): string {
  let fig = '';
  if (p.fig) {
    fig = p.fig.length >= 2 && !p.fig.startsWith('maj')
      ? `<sup class="rn-f rn-st"><span>${esc(p.fig[0])}</span><span>${esc(p.fig.slice(1))}</span></sup>`
      : `<sup class="rn-f">${esc(p.fig)}</sup>`;
  }
  return `<span class="rn">${esc(p.acc)}${esc(p.base)}${esc(p.mark)}${fig}${p.of ? '<i class="rn-of">/</i>' + numeralHtml(p.of) : ''}</span>`;
}

/** Text of a numeral id in a style: numeralLabel('bVII', true) -> 'VII' (classical minor). */
export function numeralLabel(id: string, classical = false): string {
  const d = getNumeral(id);
  return d ? numeralText(numeralParts(d, classical)) : id;
}

export function numeralName(def: NumeralDef, modes: Mode[]): string {
  return modes.length === 1 && modes[0] === 'minor' && def.nameMinor ? def.nameMinor : def.name;
}

/* ------------------------------------------------------------------ keys and spelling */

/** Tonic spelling alternatives in order of preference (key signature size). */
export function tonicCandidates(pc: number, mode: Mode): TonicSpelling[] {
  const list = TONIC_SPELLINGS[((pc % 12) + 12) % 12].slice();
  if (mode === 'minor' && (pc === 1 || pc === 8) && list.length > 1) list.reverse();   // C♯ minor, G♯ minor
  return list;
}

export interface Tone { stepIndex: number; alter: number; semis: number; pc: number }
export interface SpelledChord { tones: Tone[]; rootName: string; doubles: number; rootStep: number; rootAlter: number }

const norm12 = (n: number) => ((n % 12) + 12) % 12;

export function spellChord(tonic: TonicSpelling, def: NumeralDef): SpelledChord {
  const rootStep = (STEPS.indexOf(tonic.step) + def.degree) % 7;
  const rootPc = norm12(tonic.pc + def.semis);
  const tones: Tone[] = QUALITY[def.quality].semis.map((semis, k) => {
    const stepIndex = (rootStep + 2 * k) % 7;
    const pc = norm12(rootPc + semis);
    let alter = norm12(pc - STEP_PC[stepIndex]);
    if (alter > 6) alter -= 12;
    return { stepIndex, alter, semis, pc };
  });
  const doubles = tones.filter((t) => Math.abs(t.alter) > 1).length;
  return { tones, rootName: STEPS[tones[0].stepIndex] + accidentalGlyph(tones[0].alter), doubles, rootStep, rootAlter: tones[0].alter };
}

export function chordSymbol(sp: SpelledChord, def: NumeralDef): string {
  const q = QUALITY[def.quality];
  const bass = sp.tones[def.inversion];
  const slash = def.inversion ? '/' + STEPS[bass.stepIndex] + accidentalGlyph(bass.alter) : '';
  return sp.rootName + q.sym + slash;
}

export interface Key { pc: number; mode: Mode; tonic: TonicSpelling; name: string; tonicName: string }

/** Best tonic spelling for a set of chords: fewest double accidentals, then the common key signature. */
export function spellKey(pc: number, mode: Mode, ids: string[]): Key {
  const cands = tonicCandidates(pc, mode);
  let best = cands[0], bestScore = Infinity;
  cands.forEach((t, i) => {
    let d = 0;
    for (const id of ids) { const def = getNumeral(id); if (def) d += spellChord(t, def).doubles; }
    const score = d * 10 + i;
    if (score < bestScore) { best = t; bestScore = score; }
  });
  return { pc: norm12(pc), mode, tonic: best, tonicName: best.name, name: `${best.name} ${mode}` };
}

/** Default key name (no chord set): 'E♭ major', 'G♯ minor'. */
export function keyName(pc: number, mode: Mode): string { return spellKey(pc, mode, []).name; }

/* ------------------------------------------------------------------ voicing */

function toNote(t: Tone, midi: number): SpelledNote {
  const step = STEPS[t.stepIndex];
  return { step, alter: t.alter as SpelledNote['alter'], octave: (midi - STEP_PC[t.stepIndex] - t.alter) / 12 - 1, midi };
}

/** Close-position voicing of the tones with tone `rot` lowest at midi `low`. */
function stack(tones: Tone[], rot: number, low: number): { tone: Tone; midi: number }[] {
  const base = low - tones[rot].semis;
  return tones.map((t, k) => ({ tone: t, midi: base + t.semis + (k < rot ? 12 : 0) })).sort((a, b) => a.midi - b.midi);
}

export interface VoiceOptions { register: Register; smooth: boolean; bass: boolean }
const TOP_MAX = 86;

function cost(notes: number[], prev: number[] | undefined, center: number): number {
  const mean = notes.reduce((a, b) => a + b, 0) / notes.length;
  let c = Math.abs(mean - center) * 0.35;
  if (prev && prev.length) {
    if (prev.length === notes.length) for (let i = 0; i < notes.length; i++) c += Math.abs(notes[i] - prev[i]);
    else for (const n of notes) c += Math.min(...prev.map((p) => Math.abs(p - n)));
  }
  return c;
}

/** Voice one chord. `prev` = previous upper voices (midi, ascending) for smooth voice leading. */
export function voiceChord(sp: SpelledChord, def: NumeralDef, o: VoiceOptions, prev?: number[]): { notes: SpelledNote[]; bass: number } {
  const [lo, hi] = REGISTER_WINDOWS[o.register] ?? REGISTER_WINDOWS.middle;
  const center = (lo + hi) / 2 + 2;
  const n = sp.tones.length;
  const rots = def.inversion > 0 ? [def.inversion] : o.smooth && o.bass ? [...Array(n).keys()] : [0];
  let best: { rot: number; low: number; c: number } | undefined;
  for (const rot of rots) {
    const pc = sp.tones[rot].pc;
    for (let low = lo - 6; low <= hi + 6; low++) {
      if (norm12(low) !== pc) continue;
      const v = stack(sp.tones, rot, low);
      if (v[v.length - 1].midi > TOP_MAX) continue;
      const mids = v.map((x) => x.midi);
      // root-position mode: lowest note inside the register window (nearest to the previous chord when there is one)
      const outside = low < lo || low > hi ? 1000 : 0;
      const c = (o.smooth ? cost(mids, prev, center) : cost(mids, prev ? [prev[0]] : undefined, center) * 0.5) + (o.smooth ? outside * 0.01 : outside) + rot * 0.001;
      if (!best || c < best.c) best = { rot, low, c };
    }
  }
  if (!best) { // very high register on a wide chord: drop an octave
    const pc = sp.tones[rots[0]].pc;
    let low = lo; while (norm12(low) !== pc) low++;
    while (stack(sp.tones, rots[0], low).slice(-1)[0].midi > TOP_MAX) low -= 12;
    best = { rot: rots[0], low, c: 0 };
  }
  const v = stack(sp.tones, best.rot, best.low);
  const notes = v.map((x) => toNote(x.tone, x.midi));
  const bassPc = sp.tones[def.inversion].pc;
  let bass = notes[0].midi - 7;
  while (norm12(bass) !== bassPc) bass--;
  while (bass < 36) bass += 12;
  return { notes, bass };
}

/** Realise chords of one key as a chain (voice leading from chord to chord). */
export function realizeChain(key: Key, ids: string[], o: VoiceOptions, prev?: number[]): ProgChord[] {
  const out: ProgChord[] = [];
  let p = prev;
  for (const id of ids) {
    const def = getNumeral(id)!;
    const sp = spellChord(key.tonic, def);
    const { notes, bass } = voiceChord(sp, def, o, p);
    p = notes.map((x) => x.midi);
    const parts = numeralParts(def, false);
    const bt = sp.tones[def.inversion];
    out.push({
      id, parts, numeral: numeralText(parts), symbol: chordSymbol(sp, def), rootName: sp.rootName,
      bassName: STEPS[bt.stepIndex] + accidentalGlyph(bt.alter), notes, bass,
    });
  }
  return out;
}

export function cadenceIds(mode: Mode): string[] { return mode === 'minor' ? ['i', 'iv', 'V', 'i'] : ['I', 'IV', 'V', 'I']; }

/** Pitch classes of a numeral in a key (tests, ear-training aids). */
export function numeralPitchClasses(def: NumeralDef, tonicPc: number): number[] {
  return QUALITY[def.quality].semis.map((s) => norm12(tonicPc + def.semis + s));
}
