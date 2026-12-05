/**
 * Progression sound: the same hidden alphaTab synthesizer set-up as src/ear/audio.ts (same soundfont URL, so the service
 * worker serves it offline), but it plays a [key cadence] + progression score built by ./alphaTex.ts.
 */
import * as alphaTab from '@coderline/alphatab';
import type { InstrumentId } from '../types';
import { buildKeyPlay, buildProgPlay, playMs, type PlayOptions } from './alphaTex';
import type { ProgQuestion, ProgSettings } from './types';

export type ProgPlaySettings = Pick<ProgSettings, 'instrument' | 'tempoBpm' | 'chordBeats' | 'chordPlay' | 'bassNote'>;

export interface ProgAudio {
  preload(instrument: InstrumentId): Promise<void>;
  /** The progression; with `withKey` the key cadence comes first. Resolves when the sound has finished (or was stopped). */
  play(q: ProgQuestion, s: ProgPlaySettings, withKey: boolean): Promise<void>;
  /** Only the key-establishing cadence. */
  playKey(q: ProgQuestion, s: ProgPlaySettings): Promise<void>;
  stop(): void;
  destroy(): void;
  stats: { plays: number; keyPlays: number; withKey: number; loads: number; lastTex: string; starts: number; stale: number; cancelled: number };
  /** Engine event log (tests / debugging): what the real alphaTab player did, with timestamps. `tex` = the score the engine had loaded. */
  log: { t: number; ev: string; tex?: string; want?: string }[];
}

/** A play request waits this long before it is posted to the engine; a newer request inside the window replaces it. */
const PLAY_DEBOUNCE_MS = 30;
const SOUNDFONT_URL = (): string => new URL('soundfont/sonivox.sf2', document.baseURI).href;
const FONT_DIR = (): string => new URL('font/', document.baseURI).href;
const WARM_TEX = (instrument: InstrumentId): string =>
  `\\tempo 120 \\track "w" \\staff{score} \\tuning piano \\instrument ${instrument === 'guitar' ? 24 : 0} \\clef G2\n\\ft\n:4 C4 |`;

export const playOptions = (s: ProgPlaySettings): PlayOptions => ({
  instrument: s.instrument, bpm: s.tempoBpm, chordBeats: s.chordBeats, style: s.chordPlay, bass: s.bassNote,
});

export function createProgAudio(): ProgAudio {
  const stats = { plays: 0, keyPlays: 0, withKey: 0, loads: 0, lastTex: '', starts: 0, stale: 0, cancelled: 0 };
  const log: ProgAudio['log'] = [];
  const L = (ev: string, extra: { tex?: string; want?: string } = {}): void => { if (log.length < 4000) log.push({ t: Math.round(performance.now()), ev, ...extra }); };
  let host: HTMLElement | null = null;
  let api: alphaTab.AlphaTabApi | null = null;
  let destroyed = false;
  let loadedKey = '';
  let apiReady: Promise<void> | null = null;
  let readyWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
  let scoreFresh = false;
  let pendingTex = '';
  /** The tex of the score alphaTab currently holds (set when scoreLoaded fires for the tex() call we made). */
  let engineTex = '';
  /**
   * One play at a time. `gen` is bumped by every play()/playKey()/stop(); a job that is not the newest generation never
   * touches the engine (checked before load, before play, and again when the engine reports 'playing'). `current` is the
   * play that is allowed to be audible: an engine start that does not match it is stopped at once (stale).
   */
  let gen = 0;
  let posted = 0;   // a.play() calls made
  let seen = 0;     // engine 'playing' events received
  let chain: Promise<void> = Promise.resolve();
  let current: { gen: number; tex: string; done: () => void } | null = null;

  function unlock(): void {
    try { (api?.player?.output as unknown as { activate?: () => void } | undefined)?.activate?.(); } catch { /* no output yet */ }
  }
  const onGesture = (): void => { void ensureApi().then(unlock); };
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.addEventListener(ev, onGesture, { capture: true, once: true, passive: true });

  function setVolume(v: number): void { try { if (api) api.masterVolume = v; } catch { /* gone */ } }

  function ensureApi(): Promise<void> {
    if (apiReady) return apiReady;
    apiReady = new Promise<void>((resolve) => {
      host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.className = 'ear-audio-host prog-audio-host';
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:160px;overflow:hidden;visibility:hidden;pointer-events:none';
      document.body.appendChild(host);
      const a = new alphaTab.AlphaTabApi(host, {
        core: { fontDirectory: FONT_DIR() },
        display: { layoutMode: alphaTab.LayoutMode.Horizontal, scale: 0.5 },
        player: {
          playerMode: alphaTab.PlayerMode.EnabledSynthesizer, soundFont: SOUNDFONT_URL(),
          enableCursor: false, enableAnimatedBeatCursor: false, enableElementHighlighting: false, enableUserInteraction: false,
        },
      });
      api = a;
      a.settings.notation.elements.set(alphaTab.NotationElement.EffectTempo, false);
      a.masterVolume = 1; a.metronomeVolume = 0; a.countInVolume = 0;
      a.scoreLoaded.on(() => { scoreFresh = true; engineTex = pendingTex; L('scoreLoaded', { tex: engineTex }); });
      a.playerReady.on(() => {
        L('playerReady', { tex: engineTex });
        // alphaTab fires this more than once per load (worker + midiLoaded); only the load we are waiting for counts.
        if (!scoreFresh || !readyWaiter || engineTex !== pendingTex) return;
        const w = readyWaiter; readyWaiter = null; w.resolve();
      });
      a.playerStateChanged.on((e) => {
        const playing = (e as { state: number }).state === 1;
        L(playing ? 'state:playing' : 'state:stopped', { tex: engineTex, ...(current ? { want: current.tex } : {}) });
        if (!playing) return;
        seen++;
        if (current && current.gen === gen && current.tex === engineTex) {
          stats.starts++;
          return;
        }
        // Not the play we want: either the echo of a play() that was cancelled right after it was posted (expected, its
        // stop() is already queued behind it), or a start nobody posted (a real stale play). Silence either way.
        if (seen > posted) stats.stale++;
        else stats.cancelled++;
        L(seen > posted ? 'STALE start stopped' : 'cancelled start stopped', { tex: engineTex, ...(current ? { want: current.tex } : {}) });
        try { a.stop(); } catch { /* not playing */ }
      });
      a.error.on((e) => {
        const err = new Error(`prog audio: ${(e as Error).message ?? e}`);
        if (readyWaiter) { const w = readyWaiter; readyWaiter = null; w.reject(err); }
        finishPlay();
      });
      a.playerFinished.on(() => { L('finished', { tex: engineTex }); finishPlay(); });
      resolve();
    });
    return apiReady;
  }

  function finishPlay(): void { const c = current; current = null; c?.done(); }

  function cancelPendingLoad(): void {
    if (readyWaiter) { const w = readyWaiter; readyWaiter = null; w.reject(new Error('superseded')); }
  }

  function loadTex(tex: string): Promise<void> {
    if (!api) return Promise.reject(new Error('no api'));
    if (loadedKey === tex && engineTex === tex && api.isReadyForPlayback) return Promise.resolve();
    const a = api;
    return new Promise<void>((resolve, reject) => {
      cancelPendingLoad();
      scoreFresh = false;
      readyWaiter = { resolve: () => { loadedKey = tex; resolve(); }, reject };
      loadedKey = '';
      pendingTex = tex;
      L('tex()', { tex });
      a.tex(tex);
    });
  }

  async function preload(instrument: InstrumentId): Promise<void> {
    if (destroyed) return;
    await ensureApi();
    if (destroyed) return;
    // Queued behind (and superseded by) any real play: a warm score must never replace the one being played.
    const my = gen;
    await chain;
    if (destroyed || my !== gen) return;
    await loadTex(WARM_TEX(instrument)).catch((e: Error) => { if (e.message !== 'superseded') throw e; });
  }

  /** Silence now: invalidate every queued/running play, stop the synth, mute until the next play() unmutes. */
  function stop(): void {
    gen++;
    L('stop()');
    cancelPendingLoad();
    if (api) { try { api.stop(); } catch { /* not playing */ } setVolume(0.0001); }
    finishPlay();
  }

  /** Waits (bounded) until the engine reports itself stopped, so the old play's last events cannot land on the new one. */
  async function settle(): Promise<void> {
    const a = api!;
    for (let i = 0; i < 20 && a.playerState === alphaTab.synth.PlayerState.Playing; i++) await new Promise<void>((r) => window.setTimeout(r, 15));
  }

  async function job(my: number, score: { tex: string; beats: number }, bpm: number): Promise<void> {
    if (destroyed || my !== gen) return;               // superseded while queued: never touches the engine
    await ensureApi();
    const a = api!;
    if (loadedKey !== score.tex) stats.loads++;
    stats.lastTex = score.tex;
    try { await loadTex(score.tex); } catch (e) { if ((e as Error).message === 'superseded') return; throw e; }
    if (destroyed || my !== gen) return;
    await settle();
    await new Promise<void>((r) => window.setTimeout(r, PLAY_DEBOUNCE_MS)); // requests in the same burst (double tap, Next + replay) collapse into the last one
    if (destroyed || my !== gen) return;
    if (engineTex !== score.tex) return;               // the engine holds some other score: do not play it
    await new Promise<void>((resolve) => {
      const guard = window.setTimeout(() => { if (current?.gen === my) stop(); }, playMs(score.beats, bpm) + 3000);
      current = { gen: my, tex: score.tex, done: () => { window.clearTimeout(guard); resolve(); } };
      setVolume(1);
      a.tickPosition = 0;
      posted++;
      L('play()', { tex: engineTex, want: score.tex });
      if (!a.play()) finishPlay();
    });
  }

  function enqueue(score: { tex: string; beats: number }, bpm: number): Promise<void> {
    if (destroyed) return Promise.resolve();
    unlock();
    stop();                                            // new generation: whatever was queued or playing is void
    const my = gen;
    const run = chain.then(() => job(my, score, bpm));
    chain = run.catch(() => undefined);
    return run;
  }

  return {
    preload,
    async play(q, s, withKey) {
      stats.plays++;
      if (withKey) stats.withKey++;
      await enqueue(buildProgPlay(q, playOptions(s), withKey ? 'both' : 'prog'), s.tempoBpm);
    },
    async playKey(q, s) {
      stats.keyPlays++;
      await enqueue(buildKeyPlay(q, playOptions(s)), s.tempoBpm);
    },
    stop,
    destroy() {
      destroyed = true;
      for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.removeEventListener(ev, onGesture, { capture: true });
      stop();
      try { api?.destroy(); } catch { /* already gone */ }
      api = null; host?.remove(); host = null;
    },
    stats, log,
  };
}
