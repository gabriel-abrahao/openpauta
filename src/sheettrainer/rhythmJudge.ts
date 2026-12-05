/**
 * Sheet trainer, rhythm chapters: the timing judge (`timing: 'rhythm'`), behind the same Judge interface as the pitch judge.
 * Pure TypeScript, no DOM, no clock of its own: the caller passes time stamps (any monotonic ms clock) and tells the
 * judge when beat 0 is (`start(t0)`), after the count-in.
 *
 * ONSETS. The player has to start every note that is not a rest and not tied from the previous note. Onset i is due at
 *   T_i = t0 + startBeat * msPerBeat.
 * MATCHING. A key-down is matched to the nearest still-open onset whose distance |d| is within its ASSIGN RADIUS
 *   R_i = max(tol_i, min(0.5 beat, 0.5 * gap to the nearest neighbouring onset)),
 * so a note that is clearly late or early is still a (wrong) attempt at that note and its error counts for the summary,
 * instead of looking like a stray press plus a missing note. A key-down that matches nothing is an EXTRA press ('rest' if it
 * falls inside a rest, otherwise 'extra'); both make the exercise wrong. Key-downs earlier than the first radius (during
 * the count-in) are ignored.
 * TOLERANCE. tol_i = clamp(fraction(tier) * msPerBeat, 70, 250), at most half the gap to a neighbour (see rhythmLevels.ts).
 * LATENCY. Touch + audio latency and a habit of playing slightly behind are constant offsets and are NOT punished:
 *   - live (per press): the compensation c is the median signed error of the previous matched presses of this exercise
 *     (needs two of them), clamped to +-LEARN_CAP_MS, and the first two presses get LEARN_GRACE_MS extra tolerance;
 *   - final verdict (summary()): recomputed once, with c = the median of ALL matched presses (needs three), clamped to
 *     +-LEARN_CAP_MS. The final verdict is authoritative; the live marks are provisional.
 *   An offset beyond the cap (80 ms) is not compensated, and the summary always reports the RAW average offset and the
 *   tendency ('rushing' | 'dragging' | 'steady') so the player still hears about a habit. `latencyMs` (default 0) is a fixed
 *   device latency, e.g. from a future calibration, subtracted from every press before anything else.
 * RESTS. Pressing during a rest is wrong. TIES. Only the note-on is judged. STRICT DURATION (off by default): the key-up must
 *   land at the end of the sounding length (ties included) within max(1.2 * tol, 25 % of the length); holding on past it is
 *   judged in tick().
 * END. The exercise ends when every onset is resolved: pressed, or missed (nothing came within its radius; found by tick()).
 */
import type { Exercise, Judge, JudgeResult, PressLogEntry } from './model';
import { onsetIndices, soundingBeats } from './rhythm';
import { TOL_MAX_MS, TOL_MIN_MS, RHYTHM_TOLERANCE } from './rhythmLevels';

export const LEARN_CAP_MS = 80;
export const LEARN_GRACE_MS = 30;
export type Tendency = 'rushing' | 'dragging' | 'steady';
export type NoteStatus = 'ok' | 'early' | 'late' | 'missed' | 'wrongPitch' | 'heldShort' | 'heldLong';

export interface RhythmJudgeOpts {
  bpm: number;
  /** Tolerance tier 1..9 (default 1). */
  tier?: number;
  /** Override the tolerance in ms (tests). */
  toleranceMs?: number;
  /** Any key counts for pitch. */
  tapOnly?: boolean;
  strictDuration?: boolean;
  /** Learn the constant offset (default true). */
  learnOffset?: boolean;
  latencyMs?: number;
}

export interface NoteTiming {
  event: number;
  expectedMs: number;
  /** Raw signed error of the press in ms (+ late, - early); null when never pressed. */
  errorMs: number | null;
  /** Error after the learned constant offset (what is compared with the tolerance). */
  residualMs: number | null;
  toleranceMs: number;
  midi: number | null;
  status: NoteStatus;
  ok: boolean;
}
export interface RhythmSummary {
  ok: boolean;
  notes: NoteTiming[];
  extras: number;
  restPresses: number;
  /** Mean of the raw errors of the pressed notes (ms, + late), 0 without presses. */
  avgOffsetMs: number;
  medianOffsetMs: number;
  /** Standard deviation of the errors. */
  spreadMs: number;
  /** The constant offset that was forgiven. */
  compensationMs: number;
  tendency: Tendency;
  pressed: number;
}
export interface RhythmJudgeResult extends JudgeResult {
  reason?: 'pitch' | 'early' | 'late' | 'extra' | 'rest' | 'held' | 'ignored';
  errorMs?: number;
}
export interface RhythmJudge extends Judge {
  readonly timing: 'rhythm';
  start(t0Ms: number): void;
  readonly t0: number | null;
  readonly msPerBeat: number;
  /** Judge the passing of time: returns the events found missed (or held too long) since the last call. */
  tick(nowMs: number): number[];
  summary(): RhythmSummary;
  toleranceOf(eventIndex: number): number;
  onKeyDown(midi: number, timeMs: number): RhythmJudgeResult;
}

const median = (a: number[]): number => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 'steady' inside max(20 ms, 5 % of a beat). */
export const steadyBand = (msPerBeat: number): number => Math.max(20, 0.05 * msPerBeat);
export const tendencyOf = (avgMs: number, msPerBeat: number): Tendency => (Math.abs(avgMs) <= steadyBand(msPerBeat) ? 'steady' : avgMs > 0 ? 'dragging' : 'rushing');

interface Slot {
  event: number;
  T: number;           // ms from t0
  tol: number;
  radius: number;
  durMs: number;
  notes: number[];
  pressed?: { rel: number; err: number; midi: number; abs: number; pitchOk: boolean; liveOk: boolean };
  missed?: boolean;
  held?: boolean;      // key still down (strict)
  release?: { holdErr: number; ok: boolean };
}

export function createRhythmJudge(ex: Exercise, opts: RhythmJudgeOpts): RhythmJudge {
  const beatMs = 60000 / opts.bpm;
  const tier = opts.tier ?? 1;
  const learn = opts.learnOffset !== false;
  const latency = opts.latencyMs ?? 0;
  const ons = onsetIndices(ex);
  const baseTol = opts.toleranceMs ?? clamp(RHYTHM_TOLERANCE[clamp(tier, 1, 9)] * beatMs, TOL_MIN_MS, TOL_MAX_MS);
  const slots: Slot[] = ons.map((i, k) => {
    const T = ex.events[i].startBeat * beatMs;
    const prev = k > 0 ? T - ex.events[ons[k - 1]].startBeat * beatMs : Infinity;
    const nextGap = k + 1 < ons.length ? ex.events[ons[k + 1]].startBeat * beatMs - T : Infinity;
    const gap = Math.min(prev, nextGap);
    const tol = opts.toleranceMs !== undefined ? baseTol : Math.min(baseTol, Math.max(TOL_MIN_MS, 0.5 * gap));
    const radius = Math.max(tol, Math.min(0.5 * beatMs, 0.5 * gap));
    return { event: i, T, tol, radius, durMs: soundingBeats(ex, i) * beatMs, notes: ex.events[i].notes.map((n) => n.midi) };
  });
  const restSpans = ex.events.filter((e) => e.rest).map((e) => [e.startBeat * beatMs, (e.startBeat + e.durationBeats) * beatMs] as const);
  let t0: number | null = null;
  let extras = 0;
  let restPresses = 0;
  const log: PressLogEntry[] = [];

  const resolved = (s: Slot) => (s.missed || (!!s.pressed && (!opts.strictDuration || !!s.release || !s.pressed.pitchOk)));
  const nextOpen = () => slots.find((s) => !resolved(s));
  const nextIndex = () => nextOpen()?.event ?? ex.events.length;
  const isDone = () => slots.every(resolved);
  const result = (status: JudgeResult['status'], expectedIndex: number, extra: Partial<RhythmJudgeResult> = {}): RhythmJudgeResult =>
    ({ status, expectedIndex, nextIndex: nextIndex(), done: isDone(), ...extra });
  const holdTol = (s: Slot) => Math.max(1.2 * s.tol, 0.25 * s.durMs);

  const liveOffset = (): number => {
    if (!learn) return 0;
    const errs = slots.filter((s) => s.pressed).map((s) => s.pressed!.err);
    return errs.length >= 2 ? clamp(median(errs), -LEARN_CAP_MS, LEARN_CAP_MS) : 0;
  };

  const judge: RhythmJudge = {
    timing: 'rhythm',
    get expectedIndex() { return nextIndex(); },
    get done() { return isDone(); },
    get t0() { return t0; },
    msPerBeat: beatMs,
    log,
    start(t) { t0 = t; },
    toleranceOf(i) { return slots.find((s) => s.event === i)?.tol ?? baseTol; },
    onKeyDown(midi, timeMs) {
      if (t0 === null || isDone()) return result('pending', nextIndex(), { reason: 'ignored' });
      const rel = timeMs - t0 - latency;
      // candidates
      let best: Slot | undefined;
      for (const s of slots) {
        if (s.pressed || s.missed) continue;
        const d = rel - s.T;
        if (Math.abs(d) > s.radius) continue;
        if (!best || Math.abs(d) < Math.abs(rel - best.T)) best = s;
      }
      if (!best) {
        if (rel < slots[0].T - slots[0].radius) { log.push({ midi, timeMs, eventIndex: slots[0].event, status: 'pending' }); return result('pending', nextIndex(), { reason: 'ignored' }); }
        const inRest = restSpans.some(([a, b]) => rel >= a - 40 && rel < b);
        if (inRest) restPresses++; else extras++;
        const at = nextIndex();
        log.push({ midi, timeMs, eventIndex: at, status: 'wrong' });
        return result('wrong', at, { reason: inRest ? 'rest' : 'extra' });
      }
      const err = rel - best.T;
      const pitchOk = !!opts.tapOnly || best.notes.includes(midi);
      const nPrev = slots.filter((s) => s.pressed).length;
      const tolEff = best.tol + (learn && nPrev < 2 ? LEARN_GRACE_MS : 0);
      const timeOk = Math.abs(err - liveOffset()) <= tolEff;
      best.pressed = { rel, err, midi, abs: timeMs, pitchOk, liveOk: timeOk };
      best.held = true;
      const status: JudgeResult['status'] = pitchOk && timeOk ? 'correct' : 'wrong';
      log.push({ midi, timeMs, eventIndex: best.event, status });
      return result(status, best.event, { errorMs: err, ...(status === 'wrong' ? { reason: !pitchOk ? 'pitch' : err < 0 ? 'early' : 'late' } : {}) });
    },
    onKeyUp(midi, timeMs) {
      if (!opts.strictDuration) return;
      for (const s of slots) {
        if (!s.pressed || !s.held || s.pressed.midi !== midi) continue;
        s.held = false;
        const hold = timeMs - s.pressed.abs;
        const holdErr = hold - s.durMs;
        s.release = { holdErr, ok: Math.abs(holdErr) <= holdTol(s) };
        return;
      }
    },
    tick(nowMs) {
      if (t0 === null) return [];
      const rel = nowMs - t0 - latency;
      const out: number[] = [];
      for (const s of slots) {
        if (!s.pressed && !s.missed && rel > s.T + s.radius) { s.missed = true; out.push(s.event); }
        else if (opts.strictDuration && s.pressed && s.held && nowMs - s.pressed.abs > s.durMs + holdTol(s)) {
          s.held = false;
          s.release = { holdErr: nowMs - s.pressed.abs - s.durMs, ok: false };
          out.push(s.event);
        }
      }
      return out;
    },
    summary(): RhythmSummary {
      const pressed = slots.filter((s) => s.pressed);
      const errs = pressed.map((s) => s.pressed!.err);
      const comp = learn && errs.length >= 3 ? clamp(median(errs), -LEARN_CAP_MS, LEARN_CAP_MS) : 0;
      const avg = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : 0;
      const sd = errs.length ? Math.sqrt(errs.reduce((a, b) => a + (b - avg) ** 2, 0) / errs.length) : 0;
      const notes: NoteTiming[] = slots.map((s) => {
        const p = s.pressed;
        if (!p) return { event: s.event, expectedMs: s.T, errorMs: null, residualMs: null, toleranceMs: s.tol, midi: null, status: 'missed', ok: false };
        const res = p.err - comp;
        const timeOk = Math.abs(res) <= s.tol;
        let status: NoteStatus = !p.pitchOk ? 'wrongPitch' : !timeOk ? (res < 0 ? 'early' : 'late') : 'ok';
        if (status === 'ok' && opts.strictDuration && !(s.release?.ok)) status = (s.release?.holdErr ?? 1) < 0 ? 'heldShort' : 'heldLong';
        return { event: s.event, expectedMs: s.T, errorMs: p.err, residualMs: res, toleranceMs: s.tol, midi: p.midi, status, ok: status === 'ok' };
      });
      return {
        ok: notes.every((n) => n.ok) && extras === 0 && restPresses === 0,
        notes, extras, restPresses,
        avgOffsetMs: avg, medianOffsetMs: median(errs), spreadMs: sd, compensationMs: comp,
        tendency: tendencyOf(avg, beatMs), pressed: pressed.length,
      };
    },
    reset() {
      for (const s of slots) { delete s.pressed; delete s.missed; delete s.held; delete s.release; }
      extras = 0; restPresses = 0; t0 = null; log.length = 0;
    },
  };
  return judge;
}
