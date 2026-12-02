/**
 * Keyboard cursor navigation in the score view.
 *
 *   Left / Right              previous / next BAR
 *   Shift + Left / Right      previous / next NOTE position
 *
 * Bar semantics ("previous bar start"): bars are the bars as PLAYED (alphaTab's tick cache, so repeats
 * are unrolled). Left inside bar N (not at its very start) goes to the start of bar N; pressing it again
 * goes to the start of bar N-1. Right goes to the start of the next bar. Left at the start of the score
 * stays there; Right in the last bar stays where it is.
 *
 * Note semantics: a "note position" is a distinct onset (tick) at which at least one NOTE (not a rest) of
 * the tracks in view starts. Tracks in view: the one voice of My Voice when it is on, else the single track
 * chosen in the track picker, else all tracks. The start of the score (tick 0) always counts as a position,
 * so Shift+Left from the first note goes to the start (an anacrusis bar begins with rests).
 *
 * If a practice loop (alphaTab playback range) is active, stepping is clamped to that range.
 * Playback keeps running from the new position; when paused the cursor moves and stays.
 */
import type * as alphaTab from '@coderline/alphatab';

export interface KeyNavHost {
  api(): alphaTab.AlphaTabApi | null;
  score(): alphaTab.model.Score | null;
  /** Track indexes whose notes define "note positions". */
  tracksInView(): Set<number>;
  /** A bottom sheet or dialog is open. */
  blocked(): boolean;
  /** Scroll the cursor into view (used while paused, when alphaTab may not scroll by itself). */
  reveal(): void;
}

/** Ticks (960 per quarter) within which the cursor counts as "at the start" of a bar / note. */
const TOL = 30;
/** Minimum gap between steps for held (auto-repeating) keys. */
const REPEAT_MS = 70;

export function barStarts(api: alphaTab.AlphaTabApi): number[] {
  return (api.tickCache?.masterBars ?? []).map((m) => m.start);
}

export function noteOnsets(api: alphaTab.AlphaTabApi, tracks: Set<number>): number[] {
  const out = new Set<number>([0]);
  for (const mb of api.tickCache?.masterBars ?? []) {
    for (let bl = mb.firstBeat; bl; bl = bl.nextBeat) {
      if (bl.highlightedBeats.some((h) => tracks.has(h.beat.voice.bar.staff.track.index) && !h.beat.isRest && h.beat.notes.length > 0)) out.add(mb.start + bl.start); // beat lookups are relative to their bar
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** The tick to jump to, or null when the cursor stays. Pure, for tests. */
export function targetTick(cur: number, dir: -1 | 1, starts: number[], onsets: number[], byNote: boolean): number | null {
  if (byNote) {
    if (dir < 0) {
      for (let i = onsets.length - 1; i >= 0; i--) if (onsets[i] < cur - TOL) return onsets[i];
      return cur > TOL ? 0 : null;
    }
    return onsets.find((o) => o > cur + TOL) ?? null;
  }
  if (!starts.length) return null;
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= cur + TOL) i++;
  if (dir > 0) return i + 1 < starts.length ? starts[i + 1] : null;
  if (cur - starts[i] > TOL) return starts[i];
  return i > 0 ? starts[i - 1] : cur > TOL ? 0 : null;
}

export function createKeyNav(host: KeyNavHost) {
  let last = 0;
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || t?.isContentEditable) return;
    const api = host.api();
    if (!api || !host.score() || !api.tickCache || host.blocked()) return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    const now = performance.now();
    if (e.repeat && now - last < REPEAT_MS) return;
    last = now;
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    const byNote = e.shiftKey;
    const cur = api.tickPosition;
    let to = targetTick(cur, dir, barStarts(api), byNote ? noteOnsets(api, host.tracksInView()) : [], byNote);
    if (to === null) return;
    const r = api.playbackRange;
    if (r) to = Math.max(r.startTick, Math.min(r.endTick - 1, to));
    if (Math.abs(to - cur) < 1) return;
    api.tickPosition = to;
    requestAnimationFrame(() => host.reveal());
  }
  return { onKey };
}
