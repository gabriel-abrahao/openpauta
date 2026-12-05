import * as alphaTab from '@coderline/alphatab';
import { createEarAudio } from '../audio';
import { createEarSheet } from '../sheet';
import { buildPlayTex, playDurationMs } from '../alphaTex';
import type { InstrumentId, PlayStyle, Question, SpelledNote } from '../types';

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const STEP_PC = [0, 2, 4, 5, 7, 9, 11];

/** Hand-made spelled note: `n('E', -1, 4)` = E♭4. */
function n(step: SpelledNote['step'], alter: SpelledNote['alter'], octave: number): SpelledNote {
  return { step, alter, octave, midi: (octave + 1) * 12 + STEP_PC[STEPS.indexOf(step)] + alter };
}

function q(partial: Partial<Question> & Pick<Question, 'notes' | 'style' | 'itemId' | 'section'>): Question {
  return { index: 0, keyTonic: partial.notes[0].midi % 12, keyName: partial.notes[0].step, inversion: 0, ...partial };
}

const SAMPLES: Record<string, () => Question> = {
  /** Minor 3rd ascending from E4. */
  m3up: () => q({ section: 'intervals', itemId: 'm3', style: 'ascending', notes: [n('E', 0, 4), n('G', 0, 4)] }),
  m3down: () => q({ section: 'intervals', itemId: 'm3', style: 'descending', notes: [n('G', 0, 4), n('E', 0, 4)] }),
  /** Major 9th descending: high note first (F#5 -> E5 is a 7th, so use G5 -> F4). */
  ninthDown: () => q({ section: 'intervals', itemId: 'M9', style: 'descending', notes: [n('G', 0, 5), n('F', 0, 4)] }),
  /** Minor 3rd with flats: E♭4 -> G♭4 would be dim; use B♭3 -> D♭4. */
  flatThird: () => q({ section: 'intervals', itemId: 'm3', style: 'ascending', notes: [n('B', -1, 3), n('D', -1, 4)] }),
  tritoneTogether: () => q({ section: 'intervals', itemId: 'TT', style: 'together', notes: [n('C', 0, 4), n('F', 1, 4)] }),
  cBlock: () => q({ section: 'chords', itemId: 'maj', style: 'block', notes: [n('C', 0, 4), n('E', 0, 4), n('G', 0, 4)] }),
  cArp: () => q({ section: 'chords', itemId: 'maj', style: 'arpeggio', notes: [n('C', 0, 4), n('E', 0, 4), n('G', 0, 4)] }),
  cBoth: () => q({ section: 'chords', itemId: 'maj', style: 'arpeggio+block', notes: [n('C', 0, 4), n('E', 0, 4), n('G', 0, 4)] }),
  /** F♯ diminished 7th: F♯3 A3 C4 E♭4 (E♭ spelled for the dim 7th). */
  fsDim7Arp: () => q({ section: 'chords', itemId: 'dim7', style: 'arpeggio', notes: [n('F', 1, 3), n('A', 0, 3), n('C', 0, 4), n('E', -1, 4)] }),
  fsDim7Block: () => q({ section: 'chords', itemId: 'dim7', style: 'block', notes: [n('F', 1, 3), n('A', 0, 3), n('C', 0, 4), n('E', -1, 4)] }),
  bSharpEdge: () => q({ section: 'intervals', itemId: 'M3', style: 'ascending', notes: [n('G', 1, 3), n('B', 1, 3)] }),
  dblFlat: () => q({ section: 'chords', itemId: 'dim7', style: 'block', notes: [n('B', 0, 3), n('D', 0, 4), n('F', 0, 4), n('A', -2, 4)] }),
  lowLedger: () => q({ section: 'intervals', itemId: 'P5', style: 'ascending', notes: [n('A', 0, 2), n('E', 0, 3)] }),
  highLedger: () => q({ section: 'intervals', itemId: 'P5', style: 'descending', notes: [n('E', 0, 6), n('A', 0, 5)] }),
};

export function sampleQuestion(kind: string): Question {
  const f = SAMPLES[kind];
  if (!f) throw new Error(`unknown sample '${kind}': ${Object.keys(SAMPLES).join(', ')}`);
  return f();
}

// ---- offline rendering of a question with the app's audio export path (for the soundfont check) ----
function fft(re: Float64Array, im: Float64Array): void {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      }
    }
  }
}

export interface PcmStats {
  seconds: number; peak: number; rms: number;
  /** RMS per 100 ms window */
  env: number[];
  /** time (s) for the RMS to fall to 25 % of its max after the max */
  decay25: number;
  /** strongest spectral peak (Hz, 80..2000) in the first 0.4 s */
  f0: number;
  /** spectral centroid (Hz) of the first 0.5 s */
  centroid: number;
  /** high-band (>3 kHz) energy share in the first 0.5 s */
  highShare: number;
}

export async function renderPcm(q: Question, instrument: InstrumentId, bpm = 72, raw = false): Promise<PcmStats & { sr: number; mono?: number[] }> {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;width:300px;height:100px;visibility:hidden';
  document.body.appendChild(host);
  const sf = new Uint8Array(await (await fetch(new URL('soundfont/sonivox.sf2', document.baseURI).href)).arrayBuffer());
  const api = new alphaTab.AlphaTabApi(host, {
    core: { fontDirectory: new URL('font/', document.baseURI).href },
    player: { playerMode: alphaTab.PlayerMode.EnabledSynthesizer, soundFont: new URL('soundfont/sonivox.sf2', document.baseURI).href, enableCursor: false },
  });
  try {
    await new Promise<void>((res, rej) => {
      api.playerReady.on(() => res());
      api.error.on((e) => rej(e as Error));
      api.tex(buildPlayTex(q, instrument, bpm).tex);
    });
    const sr = 44100;
    const o = new alphaTab.synth.AudioExportOptions();
    o.sampleRate = sr; o.masterVolume = 1; o.metronomeVolume = 0; o.useSyncPoints = false;
    void sf;
    const ex = await api.exportAudio(o);
    const chunks: Float32Array[] = [];
    let channels = 0;
    const STEP = 500;
    try {
      for (;;) {
        const c = await ex.render(STEP);
        if (!c) break;
        if (!channels && c.samples.length) channels = Math.max(1, Math.round(c.samples.length / ((sr * STEP) / 1000)));
        chunks.push(c.samples);
      }
    } finally { ex.destroy(); }
    channels = channels || 2;
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const all = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { all.set(c, off); off += c.length; }
    const mono = new Float32Array(Math.floor(total / channels));
    for (let i = 0; i < mono.length; i++) { let s = 0; for (let c = 0; c < channels; c++) s += all[i * channels + c]; mono[i] = s / channels; }
    let peak = 0, sum = 0;
    for (const v of mono) { const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
    const win = Math.round(sr * 0.1);
    const env: number[] = [];
    for (let i = 0; i + win <= mono.length; i += win) {
      let s = 0; for (let k = 0; k < win; k++) s += mono[i + k] ** 2;
      env.push(Math.sqrt(s / win));
    }
    const mx = Math.max(...env);
    const imx = env.indexOf(mx);
    let decay25 = (env.length - imx) * 0.1;
    for (let i = imx; i < env.length; i++) if (env[i] < mx * 0.25) { decay25 = (i - imx) * 0.1; break; }
    const N = 8192;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N && i < mono.length; i++) re[i] = mono[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    fft(re, im);
    let num = 0, den = 0, hi = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = (k * sr) / N, m = re[k] * re[k] + im[k] * im[k];
      num += f * m; den += m; if (f > 3000) hi += m;
    }
    const N2 = 32768;
    const r2 = new Float64Array(N2), i2 = new Float64Array(N2);
    const n2 = Math.min(Math.round(sr * 0.4), mono.length);
    for (let i = 0; i < n2; i++) r2[i] = mono[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n2));
    fft(r2, i2);
    let bk = 0, bm = 0;
    for (let k = Math.ceil((80 * N2) / sr); k < (2000 * N2) / sr; k++) { const m = r2[k] ** 2 + i2[k] ** 2; if (m > bm) { bm = m; bk = k; } }
    const f0 = (bk * sr) / N2;
    return { sr, f0, mono: raw ? Array.from(mono, (v) => Math.round(v * 32767)) : undefined, seconds: mono.length / sr, peak, rms: Math.sqrt(sum / mono.length), env, decay25, centroid: den ? num / den : 0, highShare: den ? hi / den : 0 };
  } finally {
    api.destroy();
    host.remove();
  }
}

const w = window as unknown as { __ear: Record<string, unknown> };
w.__ear = w.__ear ?? {}; // dev.ts's own init runs after the eager glob imports
w.__ear.audio = { createEarAudio, createEarSheet, sampleQuestion, renderPcm, buildPlayTex, playDurationMs, sampleKinds: Object.keys(SAMPLES) } as Record<string, unknown>;
export type { PlayStyle };

// ---- mini harness page: open `#/ear-dev/audio` to try the sound and the sheet by hand ----
function harness(): void {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;z-index:1000;background:#FFFDF8;color:#2B2A33;font:15px system-ui,sans-serif;padding:12px;overflow:auto';
  root.innerHTML = `<h3 style="margin:0 0 8px">Ear audio + sheet harness</h3>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
      <select id="ea-q">${Object.keys(SAMPLES).map((k) => `<option>${k}</option>`).join('')}</select>
      <select id="ea-i"><option>piano</option><option>guitar</option></select>
      <input id="ea-t" type="number" value="72" min="40" max="160" style="width:64px">
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
      <button id="ea-play">Play</button><button id="ea-stop">Stop</button><button id="ea-rev">Reveal</button><button id="ea-clr">Clear</button>
    </div>
    <div id="ea-sheet" style="max-width:420px"></div><pre id="ea-out" style="font-size:12px"></pre>`;
  document.body.appendChild(root);
  const $ = <T extends HTMLElement>(id: string): T => root.querySelector<T>(`#${id}`)!;
  const audio = createEarAudio();
  const sheet = createEarSheet($('ea-sheet'));
  sheet.clear();
  const cur = (): { q: Question; instrument: InstrumentId; tempoBpm: number } => ({ q: sampleQuestion($<HTMLSelectElement>('ea-q').value), instrument: $<HTMLSelectElement>('ea-i').value as InstrumentId, tempoBpm: Number($<HTMLInputElement>('ea-t').value) || 72 });
  void audio.preload('piano');
  $('ea-play').onclick = () => {
    const c = cur();
    void audio.play(c.q, c).then(() => { $('ea-out').textContent = JSON.stringify(audio.stats); });
  };
  $('ea-stop').onclick = () => audio.stop();
  $('ea-rev').onclick = () => sheet.reveal(cur().q, `${cur().q.itemId} · ${cur().q.style}`);
  $('ea-clr').onclick = () => sheet.clear();
}
if (location.hash === '#/ear-dev/audio') {
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', harness);
  else harness();
}
