const MAJOR = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
// Spellings for the original key signature (fifths -7..7), so e.g. C♭ and F♯ show as written.
const MAJOR_BY_FIFTHS = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR_BY_FIFTHS = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];

const mod12 = (n: number) => ((n % 12) + 12) % 12;

export interface KeyInfo {
  fifths: number; // -7..7
  minor: boolean;
}

export function keyName(k: KeyInfo, semitones = 0): string {
  const f = Math.max(-7, Math.min(7, k.fifths));
  if (semitones === 0) return `${(k.minor ? MINOR_BY_FIFTHS : MAJOR_BY_FIFTHS)[f + 7]} ${k.minor ? 'minor' : 'major'}`;
  const majorPc = mod12(f * 7);
  const pc = mod12((k.minor ? majorPc + 9 : majorPc) + semitones);
  return `${(k.minor ? MINOR : MAJOR)[pc]} ${k.minor ? 'minor' : 'major'}`;
}

/** Key signature (fifths) after transposing by `semitones`, picking the spelling with ≤6 accidentals. */
export function transposeFifths(fifths: number, semitones: number): number {
  if (semitones % 12 === 0) return fifths;
  const pc = mod12(fifths * 7 + semitones);
  let f = mod12(pc * 7); // 7 is its own inverse mod 12
  if (f > 6) f -= 12;
  if (f === 6 && semitones < 0) f = -6; // F♯ vs G♭: follow the direction of transposition
  return f;
}

export function formatSemitones(n: number): string {
  if (n === 0) return 'Original key';
  return `${n > 0 ? '+' : '−'}${Math.abs(n)} semitone${Math.abs(n) === 1 ? '' : 's'}`;
}
