/** Sheet trainer: the pitch/order judge. See model.ts for how a rhythm judge plugs in. */
import type { Exercise, Judge, JudgeResult, PressLogEntry } from './model';

/** Notes of a chord count as "together" when they are pressed within this window (or are all held at once). */
export const CHORD_WINDOW_MS = 400;

export function createJudge(ex: Exercise, opts: { chordWindowMs?: number } = {}): Judge {
  const win = opts.chordWindowMs ?? CHORD_WINDOW_MS;
  let idx = 0;
  let down = new Map<number, number>();   // chord notes of the current event: midi -> time of the press
  let held = new Set<number>();           // keys currently held (current event only)
  const log: PressLogEntry[] = [];

  const result = (status: JudgeResult['status'], expectedIndex: number): JudgeResult =>
    ({ status, expectedIndex, nextIndex: idx, done: idx >= ex.events.length });

  return {
    timing: 'ignore',
    get expectedIndex() { return idx; },
    get done() { return idx >= ex.events.length; },
    log,
    onKeyDown(midi, timeMs) {
      if (idx >= ex.events.length) return result('pending', idx);
      const ev = ex.events[idx];
      const want = new Set(ev.notes.map((n) => n.midi));
      const at = idx;
      if (!want.has(midi)) {
        log.push({ midi, timeMs, eventIndex: at, status: 'wrong' });
        return result('wrong', at);
      }
      down.set(midi, timeMs);
      held.add(midi);
      const complete = [...want].every((m) => (held.has(m) && down.has(m)) || (down.has(m) && timeMs - down.get(m)! <= win));
      if (!complete) {
        log.push({ midi, timeMs, eventIndex: at, status: 'pending' });
        return result('pending', at);
      }
      log.push({ midi, timeMs, eventIndex: at, status: 'correct' });
      idx++;
      down = new Map();
      held = new Set();
      return result('correct', at);
    },
    onKeyUp(midi) {
      held.delete(midi);
    },
    reset() {
      idx = 0;
      down = new Map();
      held = new Set();
      log.length = 0;
    },
  };
}
