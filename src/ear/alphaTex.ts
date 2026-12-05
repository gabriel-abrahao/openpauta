/**
 * Question -> alphaTex. Pure functions (no DOM, no alphaTab import) so they can be unit-checked anywhere.
 *   buildPlayTex   the tiny score the hidden player instance plays (tempo, GM program, strum, durations)
 *   buildSheetTex  the score the sheet renders (treble clef, no key signature, spelled accidentals)
 */
import type { InstrumentId, PlayStyle, Question, SpelledNote } from './types';

/** General MIDI programs: acoustic grand piano, nylon-string guitar (steel is 25). */
export const GM_PROGRAM: Record<InstrumentId, number> = { piano: 0, guitar: 24 };

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const ACC_MODE: Record<number, string> = { [-2]: 'forceDoubleFlat', [-1]: 'forceFlat', 1: 'forceSharp', 2: 'forceDoubleSharp' };
const ACC_GLYPH: Record<number, string> = { [-2]: '\u266D\u266D', [-1]: '\u266D', 0: '', 1: '\u266F', 2: '\u266F\u266F' };

/** Strum spacing between strings (ms) for guitar chords. */
export const STRUM_MS = 35;

/** 'E♭4', 'F♯5', 'C4' */
export function noteName(n: SpelledNote): string {
  return `${n.step}${ACC_GLYPH[n.alter]}${n.octave}`;
}

/** alphaTex token for one note: the sounding pitch plus a forced accidental that matches the spelling. */
function noteTok(n: SpelledNote): string {
  const pc = ((n.midi % 12) + 12) % 12;
  const oct = Math.floor(n.midi / 12) - 1;
  const base = `${SHARP_NAMES[pc]}${oct}`;
  const acc = ACC_MODE[n.alter];
  return acc ? `${base} {acc ${acc}}` : base;
}

/** Beat as alphaTex: `:4 E4 {…}` or a chord `:2 (E4 G4) {d}`; `effects` are beat effects such as `d` (dotted) or `bd 40`. */
function beat(notes: SpelledNote[], d: number, effects: string[] = []): string {
  const toks = notes.map(noteTok);
  const body = toks.length === 1 ? toks[0] : `(${toks.join(' ')})`;
  const fx = effects.filter(Boolean).join(' ');
  return `:${d} ${body}${fx ? ` {${fx}}` : ''}`;
}

/** Standard guitar tuning, string 1 (high e) to 6 (low E), as MIDI numbers. */
const GUITAR_STRINGS = [64, 59, 55, 50, 45, 40];
const MAX_FRET = 17;

/** Assign each pitch its own string and a fret (small hand span, low frets). null when it cannot be played on a guitar. */
export function guitarFingering(midis: number[]): { string: number; fret: number }[] | null {
  const cands = midis.map((m) => {
    const c: { string: number; fret: number }[] = [];
    GUITAR_STRINGS.forEach((open, i) => {
      const fret = m - open;
      if (fret >= 0 && fret <= MAX_FRET) c.push({ string: i + 1, fret });
    });
    return c;
  });
  if (cands.some((c) => c.length === 0)) return null;
  let best: { string: number; fret: number }[] | null = null;
  let bestCost = Infinity;
  const cur: { string: number; fret: number }[] = [];
  const used = new Set<number>();
  const dfs = (i: number): void => {
    if (i === cands.length) {
      const fretted = cur.filter((c) => c.fret > 0).map((c) => c.fret);
      const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
      const cost = (span > 4 ? 100 + span : span) * 10 + (fretted.length ? Math.max(...fretted) : 0);
      if (cost < bestCost) { bestCost = cost; best = cur.map((c) => ({ ...c })); }
      return;
    }
    for (const c of cands[i]) {
      if (used.has(c.string)) continue;
      used.add(c.string); cur.push(c);
      dfs(i + 1);
      cur.pop(); used.delete(c.string);
    }
  };
  dfs(0);
  return best;
}

function ticksOfMs(ms: number, bpm: number): number {
  return Math.max(1, Math.round((ms / (60000 / bpm)) * 960));
}

export interface PlayScore { tex: string; beats: number }

/** Musical length in beats of the played material (excluding the release tail). */
export function playBeats(style: PlayStyle, noteCount: number): number {
  switch (style) {
    case 'ascending': case 'descending': case 'arpeggio': return noteCount - 1 + 2;
    case 'together': case 'block': return 3;
    case 'arpeggio+block': return noteCount + 0.5 + 3;
  }
}

/** Score used for playback. Notes are one beat each (a quarter); the last one is held 2 beats; chords ring 3. */
export function buildPlayTex(q: Question, instrument: InstrumentId, bpm: number): PlayScore {
  const notes = q.notes;
  // Guitar: write real string/fret notes (alphaTab only applies strum offsets to stringed notes). The chord is
  // fingered as a whole; single notes of a run are fingered alone (low frets).
  const gChord = instrument === 'guitar' ? guitarFingering(notes.map((n) => n.midi)) : null;
  const stringed = instrument === 'guitar' && gChord !== null;
  // `bu` = lowest string first; the duration is the whole strum (alphaTab divides it between the strings).
  const strum = stringed ? `bu ${ticksOfMs(STRUM_MS * Math.max(1, notes.length - 1), bpm)}` : '';
  const tok = (n: SpelledNote): string => {
    const f = stringed ? guitarFingering([n.midi]) : null;
    return f ? `${f[0].fret}.${f[0].string}` : noteTok(n);
  };
  const beatOf = (ns: SpelledNote[], d: number, fx: string[] = []): string => {
    if (!stringed) return beat(ns, d, fx);
    const f = ns.length === 1 ? null : guitarFingering(ns.map((n) => n.midi));
    const toks = ns.length === 1 ? [tok(ns[0])] : f ? f.map((x) => `${x.fret}.${x.string}`) : ns.map(tok);
    const fxs = fx.filter(Boolean).join(' ');
    return `:${d} ${toks.length === 1 ? toks[0] : `(${toks.join(' ')})`}${fxs ? ` {${fxs}}` : ''}`;
  };
  const chord = beatOf(notes, 2, ['d', strum]); // dotted half = 3 beats
  const run = notes.map((n, i) => beatOf([n], i === notes.length - 1 ? 2 : 4));
  let body: string;
  switch (q.style) {
    case 'ascending':
    case 'descending':
    case 'arpeggio':
      body = run.join(' ');
      break;
    case 'together':
    case 'block':
      body = chord;
      break;
    case 'arpeggio+block':
      body = [...notes.map((n) => beatOf([n], 4)), ':8 r', chord].join(' ');
      break;
  }
  const eighths = Math.min(32, Math.ceil((playBeats(q.style, notes.length) + 1) * 2) + 1);
  const head = `\\tempo ${Math.round(bpm)} \\ts ${eighths} 8 \\track "ear" \\staff{score} ${stringed ? '' : '\\tuning piano '}\\instrument ${GM_PROGRAM[instrument]} \\clef G2\n`;
  // Trailing rest: lets the last note's release tail ring out before the song ends.
  return { tex: `${head}${body} :4 r |`, beats: playBeats(q.style, notes.length) };
}

/** Expected playback length in ms (score + trailing rest of one beat). */
export function playDurationMs(q: Question, bpm: number): number {
  return (playBeats(q.style, q.notes.length) + 1) * (60000 / bpm);
}

export interface SheetScore { tex: string; bars: number; /** noteheads per bar, left to right */ perBar: number[] }

/** Score drawn by the sheet: sounding pitch in a plain treble clef, spelled accidentals, no key signature. */
export function buildSheetTex(q: Question): SheetScore {
  const notes = q.notes;
  // `\instrument 0`: a guitar program would make alphaTab draw the notes an octave too high (guitar notation).
  const head = '\\tempo 72 \\track "ear" \\staff{score} \\tuning piano \\instrument 0 \\clef G2\n';
  switch (q.style) {
    case 'ascending':
    case 'descending':
    case 'arpeggio': {
      const body = notes.map((n) => beat([n], 4)).join(' ');
      return { tex: `${head}${body} |`, bars: 1, perBar: [notes.length] };
    }
    case 'together':
    case 'block':
      return { tex: `${head}${beat(notes, 1)} |`, bars: 1, perBar: [notes.length] };
    case 'arpeggio+block': {
      const arp = notes.map((n) => beat([n], 4)).join(' ');
      return { tex: `${head}${arp} |\n${beat(notes, 1)} |`, bars: 2, perBar: [notes.length, notes.length] };
    }
  }
}

/** Empty treble staff: one invisible-ish whole rest bar. */
export const BLANK_SHEET_TEX = '\\tempo 72 \\track "ear" \\staff{score} \\tuning piano \\instrument 0 \\clef G2\n:1 r |';
