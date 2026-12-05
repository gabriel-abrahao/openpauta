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
  stats: { plays: number; keyPlays: number; withKey: number; loads: number; lastTex: string };
}

const SOUNDFONT_URL = (): string => new URL('soundfont/sonivox.sf2', document.baseURI).href;
const FONT_DIR = (): string => new URL('font/', document.baseURI).href;
const WARM_TEX = (instrument: InstrumentId): string =>
  `\\tempo 120 \\track "w" \\staff{score} \\tuning piano \\instrument ${instrument === 'guitar' ? 24 : 0} \\clef G2\n\\ft\n:4 C4 |`;

export const playOptions = (s: ProgPlaySettings): PlayOptions => ({
  instrument: s.instrument, bpm: s.tempoBpm, chordBeats: s.chordBeats, style: s.chordPlay, bass: s.bassNote,
});

export function createProgAudio(): ProgAudio {
  const stats = { plays: 0, keyPlays: 0, withKey: 0, loads: 0, lastTex: '' };
  let host: HTMLElement | null = null;
  let api: alphaTab.AlphaTabApi | null = null;
  let destroyed = false;
  let loadedKey = '';
  let apiReady: Promise<void> | null = null;
  let playDone: (() => void) | null = null;
  let playToken = 0;
  let readyWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
  let scoreFresh = false;

  function unlock(): void {
    try { (api?.player?.output as unknown as { activate?: () => void } | undefined)?.activate?.(); } catch { /* no output yet */ }
  }
  const onGesture = (): void => { void ensureApi().then(unlock); };
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.addEventListener(ev, onGesture, { capture: true, once: true, passive: true });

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
      a.scoreLoaded.on(() => { scoreFresh = true; });
      a.playerReady.on(() => {
        if (!scoreFresh || !readyWaiter) return;
        const w = readyWaiter; readyWaiter = null; w.resolve();
      });
      a.error.on((e) => {
        const err = new Error(`prog audio: ${(e as Error).message ?? e}`);
        if (readyWaiter) { const w = readyWaiter; readyWaiter = null; w.reject(err); }
        finishPlay();
      });
      a.playerFinished.on(() => finishPlay());
      resolve();
    });
    return apiReady;
  }

  function finishPlay(): void { const d = playDone; playDone = null; d?.(); }

  function loadTex(tex: string): Promise<void> {
    if (!api) return Promise.reject(new Error('no api'));
    if (loadedKey === tex && api.isReadyForPlayback) return Promise.resolve();
    const a = api;
    return new Promise<void>((resolve, reject) => {
      if (readyWaiter) readyWaiter.reject(new Error('superseded'));
      scoreFresh = false;
      readyWaiter = { resolve: () => { loadedKey = tex; resolve(); }, reject };
      loadedKey = '';
      a.tex(tex);
    });
  }

  async function preload(instrument: InstrumentId): Promise<void> {
    if (destroyed) return;
    await ensureApi();
    if (destroyed) return;
    await loadTex(WARM_TEX(instrument)).catch((e: Error) => { if (e.message !== 'superseded') throw e; });
  }

  function stop(): void {
    playToken++;
    if (api) { try { api.stop(); } catch { /* not playing */ } }
    finishPlay();
  }

  async function run(score: { tex: string; beats: number }, bpm: number): Promise<void> {
    if (destroyed) return;
    unlock();
    stop();
    const token = playToken;
    await ensureApi();
    const a = api!;
    if (loadedKey !== score.tex) stats.loads++;
    stats.lastTex = score.tex;
    try { await loadTex(score.tex); } catch (e) { if ((e as Error).message === 'superseded') return; throw e; }
    if (destroyed || token !== playToken) return;
    await new Promise<void>((resolve) => {
      const guard = window.setTimeout(() => { if (token === playToken) stop(); }, playMs(score.beats, bpm) + 3000);
      playDone = () => { window.clearTimeout(guard); resolve(); };
      a.tickPosition = 0;
      if (!a.play()) finishPlay();
    });
  }

  return {
    preload,
    async play(q, s, withKey) {
      stats.plays++;
      if (withKey) stats.withKey++;
      await run(buildProgPlay(q, playOptions(s), withKey ? 'both' : 'prog'), s.tempoBpm);
    },
    async playKey(q, s) {
      stats.keyPlays++;
      await run(buildKeyPlay(q, playOptions(s)), s.tempoBpm);
    },
    stop,
    destroy() {
      destroyed = true;
      for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) document.removeEventListener(ev, onGesture, { capture: true });
      stop();
      try { api?.destroy(); } catch { /* already gone */ }
      api = null; host?.remove(); host = null;
    },
    stats,
  };
}
