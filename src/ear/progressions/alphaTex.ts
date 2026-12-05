/**
 * Progression -> alphaTex. Pure functions (no DOM, no alphaTab import).
 *   buildProgPlay   the score the hidden player plays: [key cadence] + progression; chords as blocks or arpeggios
 *   buildKeyPlay    just the key cadence
 *   buildProgSheet  the score the sheet draws: one bar, one quarter-note chord per slot (treble clef, spelled accidentals)
 */
import { GM_PROGRAM, STRUM_MS, guitarFingering } from '../alphaTex';
import type { InstrumentId, SpelledNote } from '../types';
import type { ChordStyle, ProgChord, ProgQuestion } from './types';

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const ACC_MODE: Record<number, string> = { [-2]: 'forceDoubleFlat', [-1]: 'forceFlat', 1: 'forceSharp', 2: 'forceDoubleSharp' };

function pitchTok(midi: number): string {
  return `${SHARP_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}
function spelledTok(n: SpelledNote): string {
  const acc = ACC_MODE[n.alter];
  return acc ? `${pitchTok(n.midi)} {acc ${acc}}` : pitchTok(n.midi);
}

/** Note values in beats (quarter = 1) that alphaTex can write directly (dotted ones take a `d` effect). */
const DUR: Record<string, [string, boolean]> = {
  '0.125': [':32', false], '0.25': [':16', false], '0.375': [':16', true], '0.5': [':8', false], '0.75': [':8', true],
  '1': [':4', false], '1.5': [':4', true], '2': [':2', false], '3': [':2', true], '4': [':1', false],
};
const durOf = (beats: number): [string, boolean] | undefined => DUR[String(beats)];

export interface PlayOptions {
  instrument: InstrumentId;
  bpm: number;
  chordBeats: 1 | 2;
  style: ChordStyle;
  bass: boolean;
}

interface Ev { midis: number[]; beats: number; rest?: boolean }

function restTokens(beats: number): string[] {
  const out: string[] = [];
  let left = beats;
  for (const b of [4, 2, 1, 0.5, 0.25, 0.125]) while (left >= b - 1e-9) { out.push(`${DUR[String(b)][0]} r`); left -= b; }
  return out;
}

function chordMidis(c: ProgChord, bass: boolean, instrument: InstrumentId): number[] {
  const up = c.notes.map((n) => n.midi);
  if (!bass) return up;
  let b = c.bass;
  if (instrument === 'guitar') while (b < 40) b += 12;
  return [b, ...up];
}

function eventsFor(q: ProgQuestion, o: PlayOptions, which: 'key' | 'prog' | 'both'): Ev[] {
  const T = o.chordBeats;
  const evs: Ev[] = [];
  const addAll = (cs: ProgChord[]) => cs.forEach((c, i) => evs.push({ midis: chordMidis(c, o.bass, o.instrument), beats: i === cs.length - 1 ? T * 2 : T }));
  if (which !== 'prog') {
    addAll(q.cadence);
    evs.push({ midis: [], beats: 1, rest: true });
  }
  if (which !== 'key') addAll(q.chords);
  return evs;
}

/** The score tex and its musical length in beats (without the release tail). */
export function buildProgPlay(q: ProgQuestion, o: PlayOptions, which: 'key' | 'prog' | 'both' = 'prog'): { tex: string; beats: number } {
  const evs = eventsFor(q, o, which);
  const all = evs.flatMap((e) => e.midis);
  const stringed = o.instrument === 'guitar' && evs.every((e) => e.rest || guitarFingering(e.midis) !== null) && all.every((m) => m >= 40);
  const strum = (n: number) => (stringed && n > 1 ? `bu ${Math.max(1, Math.round((STRUM_MS * (n - 1) / (60000 / o.bpm)) * 960))}` : '');
  const tok = (m: number): string => {
    const f = stringed ? guitarFingering([m]) : null;
    return f ? `${f[0].fret}.${f[0].string}` : pitchTok(m);
  };
  const fx = (dotted: boolean, extra = '') => {
    const parts = [dotted ? 'd' : '', extra].filter(Boolean).join(' ');
    return parts ? ` {${parts}}` : '';
  };
  const out: string[] = [];
  let total = 0;
  for (const e of evs) {
    total += e.beats;
    if (e.rest) { out.push(...restTokens(e.beats)); continue; }
    if (o.style === 'block') {
      const [d, dotted] = durOf(e.beats) ?? DUR['2'];
      const f = stringed ? guitarFingering(e.midis)!.map((x) => `${x.fret}.${x.string}`) : e.midis.map(pitchTok);
      out.push(`${d} ${f.length === 1 ? f[0] : `(${f.join(' ')})`}${fx(dotted, strum(e.midis.length))}`);
    } else {
      const n = e.midis.length;
      let step = 0.25, last = e.beats - (n - 1) * step;
      for (const st of [0.25, 0.125, 0.5, 1, 0.75]) {
        const l = e.beats - (n - 1) * st;
        if (l > 0 && durOf(l)) { step = st; last = l; break; }
      }
      let pad = 0;
      if (!durOf(last)) {   // no exact value: the largest one that fits, then a rest
        const fit = Object.keys(DUR).map(Number).filter((v) => v <= last + 1e-9).sort((x, y) => y - x)[0] ?? 0.125;
        pad = last - fit; last = fit;
      }
      e.midis.forEach((m, i) => {
        const b = i === n - 1 ? last : step;
        const [d, dotted] = durOf(b) ?? DUR['4'];
        out.push(`${d} ${tok(m)}${fx(dotted)}`);
      });
      if (pad > 0) out.push(...restTokens(pad));
    }
  }
  const tail = 1;
  total += tail;
  let padded = Math.ceil(total);
  if (padded % 2) padded++;
  if (padded < 2) padded = 2;
  out.push(...restTokens(padded - total + tail));
  const head = `\\tempo ${Math.round(o.bpm)} \\ts ${padded / 2} 2 \\track "prog" \\staff{score} ${stringed ? '' : '\\tuning piano '}\\instrument ${GM_PROGRAM[o.instrument]} \\clef G2\n`;
  return { tex: `${head}${out.join(' ')} |`, beats: total - tail };
}

export function buildKeyPlay(q: ProgQuestion, o: PlayOptions): { tex: string; beats: number } { return buildProgPlay(q, o, 'key'); }

/** Expected playback length in ms for a built score (beats + one beat of tail). */
export function playMs(beats: number, bpm: number): number { return (beats + 1) * (60000 / bpm); }

export const BLANK_PROG_SHEET_TEX = '\\tempo 72 \\track "prog" \\staff{score} \\tuning piano \\instrument 0 \\clef G2\n:1 r |';

/** Revealed staff: one quarter-note chord per slot, in one bar. */
export function buildProgSheet(q: ProgQuestion): { tex: string; chords: number } {
  const n = q.chords.length;
  const body = q.chords.map((c) => {
    const toks = c.notes.map(spelledTok);
    return `:4 ${toks.length === 1 ? toks[0] : `(${toks.join(' ')})`}`;
  }).join(' ');
  return { tex: `\\tempo 72 \\ts ${n} 4 \\track "prog" \\staff{score} \\tuning piano \\instrument 0 \\clef G2\n${body} |`, chords: n };
}
