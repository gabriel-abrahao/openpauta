/**
 * One colour per track ("voice"), used everywhere a track is shown: mixer rows, piano key highlights,
 * My Voice, library card chips and the score cursor. Cycles after eight tracks.
 */
export const VOICE_COLORS = [
  '#D85A30', // coral
  '#1D9E75', // teal
  '#378ADD', // blue
  '#BA7517', // amber
  '#7F77DD', // purple
  '#D4537E', // pink
  '#639922', // green
  '#888780', // gray
] as const;

/** Cursor / highlight colour when no voice is chosen as "mine". */
export const DEFAULT_ACCENT = VOICE_COLORS[0];

export const voiceColor = (i: number): string => VOICE_COLORS[((i % VOICE_COLORS.length) + VOICE_COLORS.length) % VOICE_COLORS.length];

/** `#RRGGBB` → `r, g, b` for use inside rgba(). */
export function rgbOf(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

/** Sets the score cursor/highlight colour (CSS variables on <html>): my voice's colour, else the default accent. */
export function setCursorVoice(track: number | undefined) {
  const c = track === undefined ? DEFAULT_ACCENT : voiceColor(track);
  const s = document.documentElement.style;
  s.setProperty('--cursor', c);
  s.setProperty('--cursor-rgb', rgbOf(c));
}
