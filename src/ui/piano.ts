/**
 * On-screen piano keyboard.
 *
 * - Opened from the 🎹 button in the top bar (library and score view); state persists.
 * - Docked: bottom third of the screen; the app shrinks above it (html.piano-docked + --piano-h).
 * - Full screen: landscape (Fullscreen + Screen Orientation lock; CSS rotation fallback).
 * - Keys are labelled C4 … (middle C = C4); pressing plays a simple Web Audio piano tone.
 * - During playback the score view lights keys per track (colors = track order).
 */
import { h } from './dom';
import { sheetHandle } from './sheet';
import { voiceColor as trackColor } from './voiceColors';

/** Track colours live in voiceColors.ts; re-exported here for existing imports. */
export { trackColor };

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** White key index 0 = C-1 (MIDI 0); C4 (MIDI 60) = 35. */
const whiteToMidi = (w: number) => 12 * Math.floor(w / 7) + WHITE_OFFSETS[((w % 7) + 7) % 7];
export const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const MAX_WHITE = 74; // G9 (MIDI 127)
const MIN_KEYS = 7;
const MAX_KEYS = 52;

interface PianoState {
  open: boolean;
  mode: 'docked' | 'full';
  whiteCount: number;
  start: number; // white key index of the leftmost key
}

const KEY = 'smp.piano';

function defaultCount(): number {
  const w = Math.min(window.innerWidth || 390, screen.width || 390);
  return Math.max(14, Math.min(36, Math.round(w / 28)));
}
function centeredStart(count: number): number {
  // Put middle C (white index 35) near the middle, starting on a C when possible.
  const s = 35 - Math.round(count / 2 / 7) * 7;
  return clampStart(s, count);
}
function clampStart(s: number, count: number) {
  return Math.max(0, Math.min(MAX_WHITE + 1 - count, s));
}

function loadState(): PianoState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PianoState> | null;
    if (s && typeof s.whiteCount === 'number' && typeof s.start === 'number') {
      const whiteCount = Math.max(MIN_KEYS, Math.min(MAX_KEYS, Math.round(s.whiteCount)));
      return { open: !!s.open, mode: s.mode === 'full' ? 'full' : 'docked', whiteCount, start: clampStart(Math.round(s.start), whiteCount) };
    }
  } catch {
    /* ignore */
  }
  const whiteCount = defaultCount();
  return { open: false, mode: 'docked', whiteCount, start: centeredStart(whiteCount) };
}

// ---------------- sound (Web Audio, low latency, works without a loaded score) ----------------
let ctx: AudioContext | null = null;
const voices = new Map<number, { stop: () => void }>();

function audio(): AudioContext {
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Plays / stops one piano-like tone (shared with the sheet trainer's keyboard). */
export const playTone = (midi: number): void => startTone(midi);
export const releaseTone = (midi: number): void => stopTone(midi);

function startTone(midi: number) {
  stopTone(midi);
  const ac = audio();
  const t = ac.currentTime;
  const f = 440 * 2 ** ((midi - 69) / 12);
  const out = ac.createGain();
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(12000, f * 8), t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), t + 1.2);
  // Piano-like envelope: fast attack, quick drop, long decay.
  const peak = 0.28 * Math.min(1, 1.6 - midi / 128);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  out.gain.exponentialRampToValueAtTime(peak * 0.35, t + 0.35);
  out.gain.exponentialRampToValueAtTime(0.0001, t + 4);
  const oscs = [
    { type: 'triangle' as OscillatorType, mult: 1, gain: 1 },
    { type: 'sine' as OscillatorType, mult: 2, gain: 0.35 },
    { type: 'sine' as OscillatorType, mult: 3, gain: 0.12 },
  ].map((o) => {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = o.type;
    osc.frequency.value = f * o.mult;
    osc.detune.value = o.mult === 1 ? 0 : 3;
    g.gain.value = o.gain;
    osc.connect(g).connect(filter);
    osc.start(t);
    return osc;
  });
  filter.connect(out).connect(ac.destination);
  voices.set(midi, {
    stop: () => {
      const now = ac.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(Math.max(0.0001, out.gain.value), now);
      out.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      for (const o of oscs) o.stop(now + 0.3);
    },
  });
}

function stopTone(midi: number) {
  voices.get(midi)?.stop();
  voices.delete(midi);
}

// ---------------- the keyboard ----------------
type Listener = () => void;

class Piano {
  state = loadState();
  readonly el: HTMLElement;
  private keysEl: HTMLElement;
  private leftEdge: HTMLElement;
  private rightEdge: HTMLElement;
  private rangeLabel: HTMLElement;
  private modeBtn: HTMLButtonElement;
  private keyEls = new Map<number, HTMLElement>();
  /** midi → (track → count of sounding notes) from playback. */
  private lit = new Map<number, Map<number, number>>();
  private pointerKeys = new Map<number, number>();
  private listeners = new Set<Listener>();
  private settingsSheet: HTMLElement | null = null;
  private resizeObs: ResizeObserver;

  constructor() {
    this.keysEl = h('div', { class: 'piano-keys', role: 'group', 'aria-label': 'Piano keys' });
    this.leftEdge = h('div', { class: 'piano-edge left', hidden: true });
    this.rightEdge = h('div', { class: 'piano-edge right', hidden: true });
    this.rangeLabel = h('span', { class: 'piano-range' }, '');
    const btn = (label: string, aria: string, fn: () => void) =>
      h('button', { class: 'piano-btn', 'aria-label': aria, title: aria, onclick: fn }, label);
    this.modeBtn = btn('⤢', 'Full screen keyboard', () => this.setMode(this.state.mode === 'full' ? 'docked' : 'full'));
    this.el = h(
      'div',
      { class: 'piano', hidden: true, 'aria-label': 'Piano keyboard' },
      // Inner wrapper: the fullscreen element itself can't be transformed (browsers force transform: none).
      h(
        'div',
        { class: 'piano-inner' },
      h(
        'div',
        { class: 'piano-bar' },
        btn('«', 'One octave lower', () => this.shift(-7)),
        btn('‹', 'One key lower', () => this.shift(-1)),
        this.rangeLabel,
        btn('›', 'One key higher', () => this.shift(1)),
        btn('»', 'One octave higher', () => this.shift(7)),
        h('span', { class: 'piano-spacer' }),
        btn('⚙', 'Keyboard settings', () => this.openSettings()),
        this.modeBtn,
        btn('✕', 'Close keyboard', () => this.setOpen(false)),
      ),
      h('div', { class: 'piano-body' }, this.leftEdge, this.keysEl, this.rightEdge),
      ),
    );
    this.setupPointer();
    this.setupComputerKeyboard();
    this.resizeObs = new ResizeObserver(() => this.updateLabelDensity());
    this.resizeObs.observe(this.keysEl);
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && this.state.mode === 'full') this.setMode('docked');
    });
    const reorient = () => this.updateRotation();
    window.addEventListener('resize', reorient);
    screen.orientation?.addEventListener?.('change', reorient);
  }

  mount() {
    document.body.append(this.el);
    this.build();
    this.applyOpen();
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((f) => f());
  }
  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      /* ignore */
    }
  }

  get range(): [number, number] {
    return [whiteToMidi(this.state.start), whiteToMidi(this.state.start + this.state.whiteCount - 1)];
  }

  toggle() {
    this.setOpen(!this.state.open);
  }

  setOpen(open: boolean) {
    this.state.open = open;
    if (!open && this.state.mode === 'full') {
      this.state.mode = 'docked';
      void this.leaveFullscreen();
    }
    this.save();
    this.applyOpen();
  }

  private applyOpen() {
    const { open, mode } = this.state;
    this.el.hidden = !open;
    this.el.classList.toggle('full', open && mode === 'full');
    document.documentElement.classList.toggle('piano-docked', open && mode === 'docked');
    this.modeBtn.textContent = mode === 'full' ? '⤡' : '⤢';
    this.modeBtn.setAttribute('aria-label', mode === 'full' ? 'Dock keyboard at the bottom' : 'Full screen keyboard');
    this.modeBtn.title = this.modeBtn.getAttribute('aria-label')!;
    if (!open) this.releaseAll();
    this.updateRotation();
    this.emit();
  }

  async setMode(mode: 'docked' | 'full') {
    this.state.mode = mode;
    this.save();
    if (mode === 'full') await this.enterFullscreen();
    else await this.leaveFullscreen();
    this.applyOpen();
  }

  private async enterFullscreen() {
    try {
      if (!document.fullscreenElement && this.el.requestFullscreen) await this.el.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      /* not allowed (e.g. iOS): the CSS full-screen layout still applies */
    }
    try {
      await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
    } catch {
      /* unsupported: fall back to rotating the keyboard (updateRotation) */
    }
  }

  private async leaveFullscreen() {
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* ignore */
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* ignore */
    }
  }

  /** Full screen in a portrait window (orientation lock unavailable): rotate the keyboard 90°. */
  private updateRotation() {
    const rotate = this.state.open && this.state.mode === 'full' && window.innerHeight > window.innerWidth;
    this.el.classList.toggle('rotated', rotate);
  }

  private shift(by: number) {
    this.state.start = clampStart(this.state.start + by, this.state.whiteCount);
    this.save();
    this.build();
  }

  setLayout(whiteCount: number, start: number) {
    this.state.whiteCount = Math.max(MIN_KEYS, Math.min(MAX_KEYS, Math.round(whiteCount)));
    this.state.start = clampStart(Math.round(start), this.state.whiteCount);
    this.save();
    this.build();
  }

  /** Render the keys for the current range. */
  private build() {
    const { start, whiteCount } = this.state;
    this.keyEls.clear();
    const frag: HTMLElement[] = [];
    const ww = 100 / whiteCount;
    for (let i = 0; i < whiteCount; i++) {
      const w = start + i;
      const midi = whiteToMidi(w);
      const el = h('div', { class: 'pkey white', 'data-midi': String(midi), style: `left:${i * ww}%;width:${ww}%` }, h('span', { class: 'pkey-label' }, noteName(midi)));
      this.keyEls.set(midi, el);
      frag.push(el);
      // Black key after C, D, F, G, A (if it is still inside the range).
      const letter = ((w % 7) + 7) % 7;
      if ([0, 1, 3, 4, 5].includes(letter) && i < whiteCount - 1 && midi + 1 <= 127) {
        const b = midi + 1;
        const bw = ww * 0.62;
        const bel = h('div', { class: 'pkey black', 'data-midi': String(b), style: `left:${(i + 1) * ww - bw / 2}%;width:${bw}%` }, h('span', { class: 'pkey-label' }, noteName(b)));
        this.keyEls.set(b, bel);
        frag.push(bel);
      }
    }
    this.keysEl.replaceChildren(...frag);
    const [lo, hi] = this.range;
    this.rangeLabel.textContent = `${noteName(lo)}–${noteName(hi)}`;
    this.updateLabelDensity();
    this.repaint();
  }

  /** Hide black-key labels (and shrink white ones) when keys get narrow. */
  private updateLabelDensity() {
    const keyW = this.keysEl.clientWidth / Math.max(1, this.state.whiteCount);
    this.keysEl.classList.toggle('narrow', keyW < 30);
    this.keysEl.classList.toggle('tiny', keyW < 20);
  }

  // ---------- input ----------
  private keyAt(x: number, y: number): number | null {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.pkey');
    return el && this.keysEl.contains(el) ? Number(el.dataset.midi) : null;
  }

  private press(midi: number) {
    startTone(midi);
    this.keyEls.get(midi)?.classList.add('pressed');
    (window as unknown as { __pianoEvents?: unknown[] }).__pianoEvents?.push({ type: 'on', midi, name: noteName(midi) });
  }
  /** Play notes briefly (e.g. "give me my note") and flash their keys. */
  preview(midis: number[], ms = 1600) {
    (window as unknown as { __pianoEvents?: unknown[] }).__pianoEvents?.push({ type: 'preview', midis, names: midis.map(noteName) });
    for (const m of midis) {
      startTone(m);
      this.keyEls.get(m)?.classList.add('pressed');
    }
    setTimeout(() => {
      for (const m of midis) {
        stopTone(m);
        if (![...this.pointerKeys.values()].includes(m) && !this.computerKeys.has(m)) this.keyEls.get(m)?.classList.remove('pressed');
      }
    }, ms);
  }
  private release(midi: number) {
    stopTone(midi);
    if (![...this.pointerKeys.values()].includes(midi) && !this.computerKeys.has(midi)) this.keyEls.get(midi)?.classList.remove('pressed');
  }
  private releaseAll() {
    for (const m of this.pointerKeys.values()) this.release(m);
    this.pointerKeys.clear();
  }

  private setupPointer() {
    const k = this.keysEl;
    k.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const midi = this.keyAt(e.clientX, e.clientY);
      if (midi === null) return;
      try {
        k.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      this.pointerKeys.set(e.pointerId, midi);
      this.press(midi);
    });
    k.addEventListener('pointermove', (e) => {
      if (!this.pointerKeys.has(e.pointerId)) return;
      const midi = this.keyAt(e.clientX, e.clientY);
      const prev = this.pointerKeys.get(e.pointerId)!;
      if (midi === null || midi === prev) return;
      this.pointerKeys.set(e.pointerId, midi); // glissando
      this.release(prev);
      this.press(midi);
    });
    const up = (e: PointerEvent) => {
      const prev = this.pointerKeys.get(e.pointerId);
      if (prev === undefined) return;
      this.pointerKeys.delete(e.pointerId);
      this.release(prev);
    };
    k.addEventListener('pointerup', up);
    k.addEventListener('pointercancel', up);
    k.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Desktop: A W S E D F T G Y H U J K … play from the leftmost C on screen. */
  private computerKeys = new Set<number>();
  private setupComputerKeyboard() {
    const map = 'awsedftgyhujkolp;';
    const down = (e: KeyboardEvent) => {
      if (!this.state.open || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest('input, select, textarea, [contenteditable]')) return;
      const i = map.indexOf(e.key.toLowerCase());
      if (i < 0) return;
      const firstC = 12 * Math.ceil(whiteToMidi(this.state.start) / 12);
      const midi = firstC + i;
      if (midi > 127 || this.computerKeys.has(midi)) return;
      e.preventDefault();
      this.computerKeys.add(midi);
      this.press(midi);
    };
    const upk = (e: KeyboardEvent) => {
      const i = map.indexOf(e.key.toLowerCase());
      if (i < 0) return;
      const firstC = 12 * Math.ceil(whiteToMidi(this.state.start) / 12);
      const midi = firstC + i;
      if (!this.computerKeys.delete(midi)) return;
      this.release(midi);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', upk);
    window.addEventListener('blur', () => {
      for (const m of this.computerKeys) stopTone(m);
      this.computerKeys.clear();
      this.keysEl.querySelectorAll('.pressed').forEach((x) => x.classList.remove('pressed'));
    });
  }

  // ---------- playback highlighting ----------
  playbackOn(track: number, midi: number) {
    const m = this.lit.get(midi) ?? new Map<number, number>();
    m.set(track, (m.get(track) ?? 0) + 1);
    this.lit.set(midi, m);
    this.paintKey(midi);
    this.paintEdges();
  }
  playbackOff(track: number, midi: number) {
    const m = this.lit.get(midi);
    if (!m) return;
    const n = (m.get(track) ?? 0) - 1;
    if (n > 0) m.set(track, n);
    else m.delete(track);
    if (!m.size) this.lit.delete(midi);
    this.paintKey(midi);
    this.paintEdges();
  }
  clearPlayback() {
    const keys = [...this.lit.keys()];
    this.lit.clear();
    for (const k of keys) this.paintKey(k);
    this.paintEdges();
  }
  /** Tracks currently lit per key (for tests/diagnostics). */
  litSnapshot(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [m, t] of this.lit) out[noteName(m)] = [...t.keys()];
    return out;
  }

  private paintKey(midi: number) {
    const el = this.keyEls.get(midi);
    if (!el) return;
    const tracks = [...(this.lit.get(midi)?.keys() ?? [])].sort((a, b) => a - b);
    el.classList.toggle('lit', tracks.length > 0);
    if (!tracks.length) {
      el.style.removeProperty('--lit');
      return;
    }
    const colors = tracks.map(trackColor);
    const bg =
      colors.length === 1
        ? colors[0]
        : `linear-gradient(90deg, ${colors.map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})`;
    el.style.setProperty('--lit', bg);
  }
  private repaint() {
    for (const m of this.keyEls.keys()) this.paintKey(m);
    this.paintEdges();
  }
  private paintEdges() {
    const [lo, hi] = this.range;
    const below = new Set<number>();
    const above = new Set<number>();
    for (const [m, t] of this.lit) for (const tr of t.keys()) (m < lo ? below : m > hi ? above : null)?.add(tr);
    const set = (el: HTMLElement, tracks: Set<number>, arrow: string) => {
      el.hidden = tracks.size === 0;
      el.replaceChildren(arrow, ...[...tracks].sort().map((t) => h('span', { class: 'piano-dot', style: `background:${trackColor(t)}` })));
    };
    set(this.leftEdge, below, '◀');
    set(this.rightEdge, above, '▶');
  }

  // ---------- settings ----------
  private openSettings() {
    this.settingsSheet?.remove();
    const count = h('input', { type: 'range', min: String(MIN_KEYS), max: String(MAX_KEYS), step: '1', 'aria-label': 'Number of white keys' });
    count.value = String(this.state.whiteCount);
    const countVal = h('span', { class: 'val' }, '');
    const startW = this.state.start;
    const letter = h('select', { class: 'select', 'aria-label': 'Start note' }, ...LETTERS.map((l, i) => h('option', { value: String(i) }, l)));
    const octave = h('select', { class: 'select', 'aria-label': 'Start octave' }, ...Array.from({ length: 10 }, (_, o) => h('option', { value: String(o - 1) }, String(o - 1))));
    letter.value = String(((startW % 7) + 7) % 7);
    octave.value = String(Math.floor(startW / 7) - 1);
    const preview = h('div', { class: 'hint faint', style: 'text-align:left;margin:6px 0' }, '');
    const apply = () => {
      const n = Number(count.value);
      const s = (Number(octave.value) + 1) * 7 + Number(letter.value);
      this.setLayout(n, s);
      countVal.textContent = `${this.state.whiteCount} white keys`;
      const [lo, hi] = this.range;
      preview.textContent = `Showing ${noteName(lo)} to ${noteName(hi)}${s !== this.state.start ? ' (start moved to fit)' : ''}`;
    };
    count.addEventListener('input', apply);
    letter.addEventListener('change', apply);
    octave.addEventListener('change', apply);
    const scrim = h('div', { class: 'scrim piano-scrim' });
    const close = () => {
      scrim.remove();
      sheet.remove();
      this.settingsSheet = null;
    };
    scrim.addEventListener('click', close);
    const row = (label: string, ...c: Node[]) => h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, label), h('div', { class: 'sheet-ctrl' }, ...c));
    const sheet = h(
      'div',
      { class: 'sheet piano-sheet', role: 'dialog', 'aria-label': 'Keyboard settings' },
      sheetHandle({ id: 'pianoSettings', onClose: close }),
      h('div', { class: 'sheet-title' }, 'Keyboard'),
      row('Size', count, countVal),
      row('Starts at', letter, octave),
      preview,
      h(
        'div',
        { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end' },
        h('button', { class: 'btn', onclick: () => { const n = defaultCount(); this.setLayout(n, centeredStart(n)); close(); } }, 'Default'),
        h('button', { class: 'btn primary', onclick: close }, 'Done'),
      ),
    );
    this.settingsSheet = sheet;
    (this.state.mode === 'full' && this.state.open ? this.el : document.body).append(scrim, sheet);
    apply();
  }
}

export const piano = new Piano();
(window as unknown as { __piano?: Piano }).__piano = piano;

/** 🎹 button for top bars. */
export function pianoButton(): HTMLButtonElement {
  const b = h('button', { class: 'icon-btn light piano-toggle', 'aria-label': 'Piano keyboard', title: 'Piano keyboard', 'aria-pressed': 'false', onclick: () => piano.toggle() }, '🎹');
  let seen = false;
  const off = piano.onChange(() => {
    if (b.isConnected) seen = true;
    else if (seen) return off(); // the view was replaced: stop listening
    b.setAttribute('aria-pressed', String(piano.state.open));
  });
  b.setAttribute('aria-pressed', String(piano.state.open));
  return b;
}
