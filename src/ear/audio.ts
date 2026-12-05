/**
 * Ear trainer sound: plays a Question with the app's alphaTab synthesizer (public/soundfont/sonivox.sf2, same URL as
 * the score player, so the service worker serves it offline). One hidden, reused alphaTab instance does all playback:
 * each question becomes a tiny alphaTex score (src/ear/alphaTex.ts); replaying the same question is just seek + play.
 */
import * as alphaTab from '@coderline/alphatab';
import type { EarAudio, EarSettings, InstrumentId, Question } from './types';
import { buildPlayTex, playDurationMs } from './alphaTex';

type PlaySettings = Pick<EarSettings, 'instrument' | 'tempoBpm'>;

const SOUNDFONT_URL = (): string => new URL('soundfont/sonivox.sf2', document.baseURI).href;
const FONT_DIR = (): string => new URL('font/', document.baseURI).href;

const WARM_TEX = (instrument: InstrumentId): string =>
  `\\tempo 120 \\track "w" \\staff{score} \\tuning piano \\instrument ${instrument === 'guitar' ? 24 : 0} \\clef G2 \\ft\n:4 C4 |`;

/** EarAudio plus timing numbers for the dev harness / tests (additive: not part of the shared interface). */
export interface EarAudioDebug extends EarAudio {
  stats: { lastPrepareMs: number; lastStartMs: number; loads: number; plays: number };
}

export function createEarAudio(): EarAudioDebug {
  const stats = { lastPrepareMs: 0, lastStartMs: 0, loads: 0, plays: 0 };
  let host: HTMLElement | null = null;
  let api: alphaTab.AlphaTabApi | null = null;
  let destroyed = false;
  let loadedKey = '';
  let apiReady: Promise<void> | null = null;
  let soundFontLoaded = false;

  // The pending play() promise (resolved by playerFinished / stop()).
  let playDone: (() => void) | null = null;
  let playToken = 0;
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
      });
      a.playerReady.on(() => {
        if (!scoreFresh || !readyWaiter) return;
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
      a.playerFinished.on(() => finishPlay());
      resolve();
    });
    return apiReady;
  }

  function finishPlay(): void {
    const d = playDone;
    playDone = null;
    d?.();
  }

  /** Load a score into the hidden instance and wait until its midi is ready (soundfont included). */
  function loadTex(tex: string, key: string): Promise<void> {
    if (!api) return Promise.reject(new Error('no api'));
    if (loadedKey === key && api.isReadyForPlayback) return Promise.resolve();
    const a = api;
    return new Promise<void>((resolve, reject) => {
      if (readyWaiter) readyWaiter.reject(new Error('superseded'));
      scoreFresh = false;
      readyWaiter = {
        resolve: () => {
          loadedKey = key;
          resolve();
        },
        reject,
      };
      loadedKey = '';
      a.tex(tex);
    });
  }

  async function preload(instrument: InstrumentId): Promise<void> {
    if (destroyed) return;
    await ensureApi();
    if (destroyed) return;
    if (soundFontLoaded && loadedKey === `warm:${instrument}`) return;
    await loadTex(WARM_TEX(instrument), `warm:${instrument}`).catch((e: Error) => {
      if (e.message !== 'superseded') throw e;
    });
  }

  function stop(): void {
    playToken++;
    if (api) {
      try {
        api.stop();
      } catch {
        /* not playing */
      }
    }
    finishPlay();
  }

  async function play(q: Question, s: PlaySettings): Promise<void> {
    if (destroyed) return;
    unlock(); // still inside the tap's call stack when play() is called from a handler
    stop();
    const token = playToken;
    await ensureApi();
    const a = api!;
    const t0 = performance.now();
    const { tex } = buildPlayTex(q, s.instrument, s.tempoBpm);
    stats.plays++;
    try {
      if (loadedKey !== tex) stats.loads++;
      await loadTex(tex, tex);
    } catch (e) {
      if ((e as Error).message === 'superseded') return;
      throw e;
    }
    if (destroyed || token !== playToken) return;
    await new Promise<void>((resolve) => {
      const expected = playDurationMs(q, s.tempoBpm);
      // Safety net: never leave play() pending if alphaTab misses playerFinished.
      const guard = window.setTimeout(() => {
        if (token === playToken) stop();
      }, expected + 3000);
      playDone = () => {
        window.clearTimeout(guard);
        resolve();
      };
      a.tickPosition = 0;
      stats.lastPrepareMs = performance.now() - t0;
      if (!a.play()) {
        finishPlay();
      }
      stats.lastStartMs = performance.now() - t0;
    });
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

  return { preload, play, stop, destroy, stats };
}
