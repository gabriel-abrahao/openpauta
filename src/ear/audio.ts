/**
 * Ear trainer sound: plays a Question with the app's alphaTab synthesizer (public/soundfont/sonivox.sf2, same URL as
 * the score player, so the service worker serves it offline). One hidden, reused alphaTab instance does all playback:
 * each question becomes a tiny alphaTex score (src/ear/alphaTex.ts); replaying the same question is just seek + play.
 */
import * as alphaTab from '@coderline/alphatab';
import type { EarAudio, EarSettings, InstrumentId, Question } from './types';
import { buildPlayTex, playDurationMs } from './alphaTex';

type PlaySettings = Pick<EarSettings, 'instrument' | 'tempoBpm'>;

/** A play request waits this long before it is posted to the engine; a newer request inside the window replaces it. */
const PLAY_DEBOUNCE_MS = 30;
const SOUNDFONT_URL = (): string => new URL('soundfont/sonivox.sf2', document.baseURI).href;
const FONT_DIR = (): string => new URL('font/', document.baseURI).href;

const WARM_TEX = (instrument: InstrumentId): string =>
  `\\tempo 120 \\track "w" \\staff{score} \\tuning piano \\instrument ${instrument === 'guitar' ? 24 : 0} \\clef G2 \\ft\n:4 C4 |`;

/** EarAudio plus timing numbers for the dev harness / tests (additive: not part of the shared interface). */
export interface EarAudioDebug extends EarAudio {
  stats: { lastPrepareMs: number; lastStartMs: number; loads: number; plays: number; starts: number; stale: number; cancelled: number };
  /** Engine event log (tests / debugging): what the real alphaTab player did. `tex` = the score the engine had loaded. */
  log: { t: number; ev: string; tex?: string; want?: string }[];
}

export function createEarAudio(): EarAudioDebug {
  const stats = { lastPrepareMs: 0, lastStartMs: 0, loads: 0, plays: 0, starts: 0, stale: 0, cancelled: 0 };
  const log: EarAudioDebug['log'] = [];
  const L = (ev: string, extra: { tex?: string; want?: string } = {}): void => { if (log.length < 4000) log.push({ t: Math.round(performance.now()), ev, ...extra }); };
  let host: HTMLElement | null = null;
  let api: alphaTab.AlphaTabApi | null = null;
  let destroyed = false;
  let loadedKey = '';
  let apiReady: Promise<void> | null = null;
  let soundFontLoaded = false;

  // One play at a time: `gen` is bumped by every play()/stop(); a job that is not the newest never touches the engine, and
  // an engine start that does not match `current` (an older play, a warm score) is stopped at once.
  let gen = 0;
  let posted = 0;   // a.play() calls made
  let seen = 0;     // engine 'playing' events received
  let chain: Promise<void> = Promise.resolve();
  let current: { gen: number; key: string; done: () => void } | null = null;
  let pendingKey = '';
  let engineKey = '';   // key of the score alphaTab currently holds (set when scoreLoaded fires for our tex() call)
  // The pending "midi for the current score is ready" waiter.
  let readyWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
  let scoreFresh = false;

  /**
   * Browsers only start an AudioContext inside a user gesture. alphaTab resumes its context in play(), but our play()
   * first awaits a short load, so also unlock on the very first tap/key anywhere (safe to call repeatedly).
   */
  function unlock(): void {
    try {
      (api?.player?.output as unknown as { activate?: () => void } | undefined)?.activate?.();
    } catch {
      /* no output yet */
    }
  }
  const onGesture = (): void => {
    void ensureApi().then(unlock);
  };
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.addEventListener(ev, onGesture, { capture: true, once: true, passive: true });

  function ensureApi(): Promise<void> {
    if (apiReady) return apiReady;
    apiReady = new Promise<void>((resolve) => {
      host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.className = 'ear-audio-host';
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:160px;overflow:hidden;visibility:hidden;pointer-events:none';
      document.body.appendChild(host);
      const a = new alphaTab.AlphaTabApi(host, {
        core: { fontDirectory: FONT_DIR() },
        display: { layoutMode: alphaTab.LayoutMode.Horizontal, scale: 0.5 },
        player: {
          playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
          soundFont: SOUNDFONT_URL(),
          enableCursor: false,
          enableAnimatedBeatCursor: false,
          enableElementHighlighting: false,
          enableUserInteraction: false,
        },
      });
      api = a;
      a.settings.notation.elements.set(alphaTab.NotationElement.EffectTempo, false);
      a.masterVolume = 1;
      a.metronomeVolume = 0;
      a.countInVolume = 0;
      a.soundFontLoaded.on(() => {
        soundFontLoaded = true;
      });
      a.scoreLoaded.on(() => {
        scoreFresh = true;
        engineKey = pendingKey;
        L('scoreLoaded', { tex: engineKey });
      });
      a.playerStateChanged.on((e) => {
        const playing = (e as { state: number }).state === 1;
        L(playing ? 'state:playing' : 'state:stopped', { tex: engineKey, ...(current ? { want: current.key } : {}) });
        if (!playing) return;
        seen++;
        if (current && current.gen === gen && current.key === engineKey) {
          stats.starts++;
          return;
        }
        // Not the play we want: either the echo of a play() that was cancelled right after it was posted (expected, its
        // stop() is already queued behind it), or a start nobody posted (a real stale play). Silence either way.
        if (seen > posted) stats.stale++;
        else stats.cancelled++;
        L(seen > posted ? 'STALE start stopped' : 'cancelled start stopped', { tex: engineKey, ...(current ? { want: current.key } : {}) });
        try { a.stop(); } catch { /* not playing */ }
      });
      a.playerReady.on(() => {
        L('playerReady', { tex: engineKey });
        if (!scoreFresh || !readyWaiter || engineKey !== pendingKey) return;
        const w = readyWaiter;
        readyWaiter = null;
        w.resolve();
      });
      a.error.on((e) => {
        const err = new Error(`ear audio: ${(e as Error).message ?? e}`);
        if (readyWaiter) {
          const w = readyWaiter;
          readyWaiter = null;
          w.reject(err);
        }
        finishPlay();
      });
      a.playerFinished.on(() => {
        L('finished', { tex: engineKey });
        finishPlay();
      });
      resolve();
    });
    return apiReady;
  }

  function finishPlay(): void {
    const c = current;
    current = null;
    c?.done();
  }

  function cancelPendingLoad(): void {
    if (readyWaiter) {
      const w = readyWaiter;
      readyWaiter = null;
      w.reject(new Error('superseded'));
    }
  }

  /** Load a score into the hidden instance and wait until its midi is ready (soundfont included). */
  function loadTex(tex: string, key: string): Promise<void> {
    if (!api) return Promise.reject(new Error('no api'));
    if (loadedKey === key && engineKey === key && api.isReadyForPlayback) return Promise.resolve();
    const a = api;
    return new Promise<void>((resolve, reject) => {
      cancelPendingLoad();
      scoreFresh = false;
      readyWaiter = {
        resolve: () => {
          loadedKey = key;
          resolve();
        },
        reject,
      };
      loadedKey = '';
      pendingKey = key;
      L('tex()', { tex: key });
      a.tex(tex);
    });
  }

  async function preload(instrument: InstrumentId): Promise<void> {
    if (destroyed) return;
    await ensureApi();
    if (destroyed) return;
    if (soundFontLoaded && loadedKey === `warm:${instrument}` && engineKey === loadedKey) return;
    // Behind (and superseded by) any real play: a warm score must never replace the one being played.
    const my = gen;
    await chain;
    if (destroyed || my !== gen) return;
    await loadTex(WARM_TEX(instrument), `warm:${instrument}`).catch((e: Error) => {
      if (e.message !== 'superseded') throw e;
    });
  }

  /** Silence now: invalidate every queued/running play, stop the synth, mute until the next play() unmutes. */
  function stop(): void {
    gen++;
    L('stop()');
    cancelPendingLoad();
    if (api) {
      try {
        api.stop();
      } catch {
        /* not playing */
      }
      setVolume(0.0001);
    }
    finishPlay();
  }

  function setVolume(v: number): void {
    try {
      if (api) api.masterVolume = v;
    } catch {
      /* gone */
    }
  }

  /** Waits (bounded) until the engine reports itself stopped, so the old play's last events cannot land on the new one. */
  async function settle(): Promise<void> {
    const a = api!;
    for (let i = 0; i < 20 && a.playerState === alphaTab.synth.PlayerState.Playing; i++) await new Promise<void>((r) => window.setTimeout(r, 15));
  }

  async function job(my: number, q: Question, s: PlaySettings): Promise<void> {
    if (destroyed || my !== gen) return; // superseded while queued: never touches the engine
    await ensureApi();
    const a = api!;
    const t0 = performance.now();
    const { tex } = buildPlayTex(q, s.instrument, s.tempoBpm);
    try {
      if (loadedKey !== tex) stats.loads++;
      await loadTex(tex, tex);
    } catch (e) {
      if ((e as Error).message === 'superseded') return;
      throw e;
    }
    if (destroyed || my !== gen) return;
    await settle();
    await new Promise<void>((r) => window.setTimeout(r, PLAY_DEBOUNCE_MS)); // requests in the same burst (double tap, Next + replay) collapse into the last one
    if (destroyed || my !== gen) return;
    if (engineKey !== tex) return; // the engine holds some other score: do not play it
    await new Promise<void>((resolve) => {
      const expected = playDurationMs(q, s.tempoBpm);
      // Safety net: never leave play() pending if alphaTab misses playerFinished.
      const guard = window.setTimeout(() => {
        if (current?.gen === my) stop();
      }, expected + 3000);
      current = {
        gen: my,
        key: tex,
        done: () => {
          window.clearTimeout(guard);
          resolve();
        },
      };
      setVolume(1);
      a.tickPosition = 0;
      stats.lastPrepareMs = performance.now() - t0;
      posted++;
      L('play()', { tex: engineKey, want: tex });
      if (!a.play()) {
        finishPlay();
      }
      stats.lastStartMs = performance.now() - t0;
    });
  }

  function play(q: Question, s: PlaySettings): Promise<void> {
    if (destroyed) return Promise.resolve();
    unlock(); // still inside the tap's call stack when play() is called from a handler
    stats.plays++;
    stop(); // new generation: whatever was queued or playing is void
    const my = gen;
    const run = chain.then(() => job(my, q, s));
    chain = run.catch(() => undefined);
    return run;
  }

  function destroy(): void {
    destroyed = true;
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.removeEventListener(ev, onGesture, { capture: true });
    stop();
    try {
      api?.destroy();
    } catch {
      /* already gone */
    }
    api = null;
    host?.remove();
    host = null;
  }

  return { preload, play, stop, destroy, stats, log };
}
