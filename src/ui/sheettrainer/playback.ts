/**
 * Sheet trainer: plays an Exercise with the app's piano tone (timers, no scheduling lib). Uses startBeat and
 * durationBeats of every event, so a later rhythm exercise (other values, rests = gaps between events) plays correctly.
 */
import type { Exercise } from '../../sheettrainer/model';
import { playTone, releaseTone } from '../piano';

/** What was played, newest last (capped); tests read it as `window.__sheet.playLog`. */
export const playLog: { midi: number; event: number; t: number }[] = [];

export interface Playback { stop(): void; readonly playing: boolean }

export function playExercise(ex: Exercise, h: { bpm?: number; onEvent?(i: number): void; onEnd?(): void; muted?: () => boolean }): Playback {
  const beatMs = 60000 / (h.bpm ?? 84);
  const timers: number[] = [];
  const sounding = new Set<number>();
  let playing = true;
  const finish = (natural: boolean) => {
    if (!playing) return;
    playing = false;
    timers.forEach(clearTimeout);
    for (const m of sounding) releaseTone(m);
    sounding.clear();
    h.onEvent?.(-1);
    if (natural) h.onEnd?.();
  };
  let end = 0;
  ex.events.forEach((ev, i) => {
    timers.push(window.setTimeout(() => {
      h.onEvent?.(i);
      for (const n of ev.notes) {
        if (!h.muted?.()) playTone(n.midi);
        sounding.add(n.midi);
        playLog.push({ midi: n.midi, event: i, t: performance.now() });
        if (playLog.length > 500) playLog.shift();
      }
    }, ev.startBeat * beatMs));
    const off = (ev.startBeat + Math.min(ev.durationBeats, 1) * 0.9) * beatMs;
    timers.push(window.setTimeout(() => { for (const n of ev.notes) { releaseTone(n.midi); sounding.delete(n.midi); } }, off));
    end = Math.max(end, (ev.startBeat + ev.durationBeats) * beatMs);
  });
  timers.push(window.setTimeout(() => finish(true), end + 120));
  return { stop: () => finish(false), get playing() { return playing; } };
}
