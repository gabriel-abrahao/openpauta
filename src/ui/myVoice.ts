/**
 * Optional "My Voice" mode for choir practice: follow your own part.
 * Off by default and never prompts; a 🎤 button in the score's top bar opens this sheet.
 *
 * Choosing a voice lets you: solo/mute it, balance me / other voices / accompaniment,
 * show only your staff or fade the others, have the piano follow your voice, enlarge lyrics,
 * loop bars (with an optional speed ramp), hear your starting note, and share your part
 * (images, a practice audio file, or the score with your voice named).
 * Turning it off (None) restores the view and mixer as they were before it was turned on.
 */
import * as alphaTab from '@coderline/alphatab';
import type { MyVoiceOpts, ScorePrefs, ScoreRecord } from '../library/db';
import { download } from '../storage/backup';
import { musicXmlText } from '../storage/exportScore';
import { h, toast } from './dom';
import { piano, trackColor } from './piano';
import { sheetHandle } from './sheet';
import { setCursorVoice } from './voiceColors';

export interface MyVoiceHost {
  api(): alphaTab.AlphaTabApi | null;
  score(): alphaTab.model.Score | null;
  prefs(): ScorePrefs;
  persist(): void;
  trackLabel(i: number): string;
  /** Re-apply + redraw mute/solo, the shown tracks and the settings sheet. */
  refreshMixer(): void;
  applyTrackView(): void;
  /** Open one of the score view's sheets (null closes all). */
  openSheet(which: HTMLElement | null): void;
  openExportImages(tracks: number[]): void;
  record(): Promise<ScoreRecord | undefined>;
  /** Playback speed chosen in settings (the loop's speed ramp overrides it temporarily). */
  baseSpeed(): number;
  /** Lyrics-only view (score ⚙ View: Lyrics). */
  isLyrics(): boolean;
  setLyrics(on: boolean): void;
}

const ACCOMP_RE = /piano|klavier|organ|orgel|guitar|gitarre|keyboard|accomp|begleit|harp|bass guitar|e-bass|drum|percuss/i;
const DEFAULT_BALANCE = { me: 1, others: 0.6, accomp: 0.8 };
const RAMP_START = 0.7;
const RAMP_STEP = 0.1;

export function createMyVoice(host: MyVoiceHost) {
  // ---------- state helpers ----------
  const opts = (): MyVoiceOpts => (host.prefs().myVoiceOpts ??= {});
  const me = () => host.prefs().myVoice;
  const active = () => me() !== undefined && !!host.score() && me()! < host.score()!.tracks.length;
  const balance = () => ({ ...DEFAULT_BALANCE, ...(opts().balance ?? {}) });
  function accompaniment(): Set<number> {
    const s = host.score();
    if (!s) return new Set();
    if (opts().accompaniment) return new Set(opts().accompaniment);
    return new Set(s.tracks.map((t) => t.index).filter((i) => i !== me() && ACCOMP_RE.test(host.trackLabel(i))));
  }

  // ---------- elements ----------
  const button = h('button', { class: 'btn mv-btn', 'aria-label': 'My voice', title: 'My voice (choir practice)' }, '🎤');
  const body = h('div', { class: 'mv-body' });
  const sheet = h(
    'div',
    { class: 'sheet mv-sheet', role: 'dialog', 'aria-label': 'My voice', hidden: true },
    sheetHandle({ id: 'myVoice', onClose: () => host.openSheet(null) }),
    h('div', { class: 'sheet-title' }, '🎤 My voice'),
    body,
  );
  button.addEventListener('click', () => {
    if (sheet.hidden !== false) {
      draw();
      host.openSheet(sheet);
    } else host.openSheet(null);
  });
  const loopStatus = h('div', { class: 'hint faint mv-loop-status' }, '');

  function updateButton() {
    const on = active();
    button.replaceChildren(
      ...(on ? [h('span', { class: 'voice-dot', style: `background:${trackColor(me()!)}`, 'aria-hidden': 'true' }), `🎤 ${host.trackLabel(me()!)}`] : ['🎤']),
    );
    button.classList.toggle('on', on);
    if (on) button.style.setProperty('--voice', trackColor(me()!));
    else button.style.removeProperty('--voice');
    setCursorVoice(on ? me() : undefined);
    button.setAttribute('aria-label', on ? `My voice: ${host.trackLabel(me()!)}` : 'My voice (off)');
  }

  // ---------- apply ----------
  function applyVolumes() {
    const api = host.api();
    const s = host.score();
    if (!api || !s) return;
    const vols: Record<number, number> = {};
    const acc = accompaniment();
    const b = balance();
    for (const t of s.tracks) {
      const v = !active() ? 1 : t.index === me() ? b.me : acc.has(t.index) ? b.accomp : b.others;
      vols[t.index] = v;
      api.changeTrackVolume([t], v);
    }
    (window as unknown as { __myVoiceVolumes?: unknown }).__myVoiceVolumes = vols;
  }

  // Faded other staves ("my staff highlighted"): grey colour styles on the other tracks' bars, beats and notes.
  let faded = false;
  function enumValues(e: object): number[] {
    return Object.values(e).filter((v): v is number => typeof v === 'number');
  }
  function styled<T extends { colors: Map<number, alphaTab.model.Color | null> }>(make: () => T, values: number[], color: alphaTab.model.Color): T {
    const st = make();
    for (const v of values) st.colors.set(v, color);
    return st;
  }
  function applyHighlight(): boolean {
    const s = host.score();
    if (!s) return false;
    const want = active() && opts().display === 'highlight';
    if (!want && !faded) return false;
    const grey = new alphaTab.model.Color(150, 146, 136, 140);
    const hex = parseInt(trackColor(me() ?? 0).slice(1), 16);
    const mine = new alphaTab.model.Color((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255);
    const M = alphaTab.model;
    const barVals = enumValues(M.BarSubElement);
    const beatVals = enumValues(M.BeatSubElement);
    const noteVals = enumValues(M.NoteSubElement);
    for (const t of s.tracks) {
      const fade = want && t.index !== me();
      // My voice: its notes in my colour (staff lines stay ink). Others: greyed out.
      const own = want && t.index === me();
      for (const st of t.staves)
        for (const bar of st.bars) {
          bar.style = fade ? styled(() => new M.BarStyle(), barVals, grey) : undefined;
          for (const v of bar.voices)
            for (const beat of v.beats) {
              beat.style = fade ? styled(() => new M.BeatStyle(), beatVals, grey) : own ? styled(() => new M.BeatStyle(), beatVals, mine) : undefined;
              for (const n of beat.notes)
                n.style = fade ? styled(() => new M.NoteStyle(), noteVals, grey) : own ? styled(() => new M.NoteStyle(), noteVals, mine) : undefined;
            }
        }
    }
    faded = want;
    return true;
  }

  let lyricsDefault: alphaTab.model.Font | null = null;
  function applyLyrics(): boolean {
    const api = host.api();
    if (!api) return false;
    const fonts = api.settings.display.resources.elementFonts;
    const cur = fonts.get(alphaTab.NotationElement.EffectLyrics);
    if (!cur) return false;
    lyricsDefault ??= cur;
    const want = active() && !!opts().largeLyrics;
    const next = want ? lyricsDefault.withSize(lyricsDefault.size * 1.5) : lyricsDefault;
    if (cur.size === next.size) return false;
    fonts.set(alphaTab.NotationElement.EffectLyrics, next);
    return true;
  }

  /** Everything that changes the rendering; re-renders once if needed. */
  function applyDisplay(render = true) {
    const p = host.prefs();
    if (active()) {
      const d = opts().display ?? 'all';
      p.trackView = d === 'mine' ? me()! : (opts().saved?.trackView ?? 'all');
      if (opts().pianoFollows) p.pianoTracks = [me()!];
    }
    const changedStyles = applyHighlight();
    const changedFonts = applyLyrics();
    const api = host.api();
    if (api && (changedFonts || changedStyles)) api.updateSettings();
    if (render) host.applyTrackView(); // renders with the current track selection (and styles/fonts)
    piano.clearPlayback();
  }

  // ---------- loop ----------
  let loopCount = 0;
  function loopTicks(): { start: number; end: number } | null {
    const s = host.score();
    const l = opts().loop;
    if (!s || !l) return null;
    const n = s.masterBars.length;
    const from = Math.max(1, Math.min(n, l.from));
    const to = Math.max(from, Math.min(n, l.to));
    const a = s.masterBars[from - 1];
    const b = s.masterBars[to - 1];
    return { start: a.start, end: b.start + b.calculateDuration() };
  }
  function applyLoop(seek: boolean) {
    const api = host.api();
    if (!api) return;
    const l = opts().loop;
    const t = active() && l?.on ? loopTicks() : null;
    if (t) {
      const r = new alphaTab.synth.PlaybackRange();
      r.startTick = t.start;
      r.endTick = t.end;
      api.playbackRange = r;
      api.isLooping = true;
      if (seek) api.tickPosition = t.start;
      loopCount = 1;
      api.playbackSpeed = l!.ramp ? Math.min(host.baseSpeed(), RAMP_START) : host.baseSpeed();
    } else {
      api.playbackRange = null;
      api.isLooping = false;
      api.playbackSpeed = host.baseSpeed();
      loopCount = 0;
    }
    updateLoopStatus();
  }
  function updateLoopStatus() {
    const l = opts().loop;
    const api = host.api();
    if (!active() || !l?.on || !api) {
      loopStatus.textContent = '';
      return;
    }
    loopStatus.textContent = `Looping bars ${l.from}–${l.to} · repetition ${loopCount} · speed ${Math.round(api.playbackSpeed * 100)}%`;
  }
  /** alphaTab reports each loop repetition as "finished" followed by a seek back to the start. */
  function onFinished() {
    const l = opts().loop;
    const api = host.api();
    if (!active() || !l?.on || !api?.isLooping) return;
    loopCount++;
    if (l.ramp) api.playbackSpeed = Math.min(host.baseSpeed(), Math.round((api.playbackSpeed + RAMP_STEP) * 100) / 100);
    updateLoopStatus();
  }

  // ---------- starting note / chord ----------
  function startTick(): number {
    const api = host.api();
    const t = active() && opts().loop?.on ? loopTicks() : null;
    return t ? t.start : (api?.tickPosition ?? 0);
  }
  /** Notes (sounding MIDI) of a track's first beat with notes at or after `tick`. */
  function notesAt(trackIndex: number, tick: number): number[] {
    const s = host.score();
    if (!s) return [];
    const shift = host.prefs().transpose ?? 0;
    let best: alphaTab.model.Beat | null = null;
    for (const st of s.tracks[trackIndex].staves)
      for (const bar of st.bars)
        for (const v of bar.voices)
          for (const b of v.beats) {
            if (b.isRest || !b.notes.length) continue;
            const start = b.absolutePlaybackStart;
            if (start + b.playbackDuration <= tick) continue;
            if (!best || start < best.absolutePlaybackStart) best = b;
          }
    return best ? best.notes.map((n) => n.realValue + shift).filter((m) => m >= 0 && m <= 127) : [];
  }
  function playMyNote() {
    if (!active()) return;
    const notes = notesAt(me()!, startTick());
    if (!notes.length) return toast('No notes for your voice after this point');
    piano.preview([Math.max(...notes)]); // the top note if the staff has chords
  }
  function playChord() {
    const s = host.score();
    if (!s) return;
    const acc = accompaniment();
    const tick = startTick();
    const all = new Set<number>();
    for (const t of s.tracks) if (!acc.has(t.index)) for (const m of notesAt(t.index, tick)) all.add(m);
    if (!all.size) return toast('No notes found after this point');
    piano.preview([...all].sort((a, b) => a - b));
  }

  // ---------- share ----------
  function safe(s: string) {
    return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'score';
  }
  async function shareFile(file: File, text: string) {
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (/Android|iPhone|iPad/i.test(navigator.userAgent) && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: file.name, text });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    download(file, file.name);
  }

  async function shareScore() {
    const rec = await host.record();
    if (!rec || !active()) return;
    const voice = host.trackLabel(me()!);
    const file = new File([musicXmlText(rec)], `${safe(rec.title)} (${safe(voice)}).musicxml`, {
      type: 'application/vnd.recordare.musicxml+xml',
    });
    await shareFile(
      file,
      `"${rec.title}" — my voice: ${voice}. Open the file in OpenPauta (${new URL('./', document.baseURI).href}); it selects "${voice}" as My Voice.`,
    );
  }

  let exporting = false;
  async function practiceAudio() {
    const api = host.api();
    const s = host.score();
    const rec = await host.record();
    if (!api || !s || !rec || !active() || exporting) return;
    if (!api.isReadyForPlayback) return toast('Sounds are still loading, try again in a moment');
    exporting = true;
    const status = h('span', {}, 'Preparing…');
    audioRow.replaceChildren(status);
    try {
      const o = new alphaTab.synth.AudioExportOptions();
      const sampleRate = 22050;
      o.sampleRate = sampleRate;
      o.masterVolume = 1;
      o.metronomeVolume = 0;
      o.useSyncPoints = false;
      const acc = accompaniment();
      const b = balance();
      for (const t of s.tracks) {
        o.trackVolume.set(t.index, t.index === me() ? b.me : acc.has(t.index) ? b.accomp : b.others);
        o.trackTranspositionPitches.set(t.index, host.prefs().transpose ?? 0);
      }
      const exporter = await api.exportAudio(o);
      const chunks: Float32Array[] = [];
      let channels = 0;
      const STEP = 1000;
      try {
        for (;;) {
          const c = await exporter.render(STEP);
          if (!c) break;
          if (!channels && c.samples.length) channels = Math.max(1, Math.round(c.samples.length / ((sampleRate * STEP) / 1000)));
          chunks.push(c.samples);
          status.textContent = `Rendering audio… ${Math.min(99, Math.round((c.currentTime / Math.max(1, c.endTime)) * 100))}%`;
        }
      } finally {
        exporter.destroy();
      }
      const wav = encodeWav(chunks, channels || 2, sampleRate);
      const voice = host.trackLabel(me()!);
      const file = new File([wav], `${safe(rec.title)} - ${safe(voice)} practice.wav`, { type: 'audio/wav' });
      (window as unknown as { __practiceAudio?: unknown }).__practiceAudio = { bytes: wav.size, channels, seconds: (wav.size - 44) / 2 / sampleRate };
      await shareFile(file, `Practice track for "${rec.title}" — ${voice} loud, the other parts quieter.`);
    } catch (e) {
      toast(`Audio export failed: ${(e as Error).message}`, 6000);
    } finally {
      exporting = false;
      draw();
    }
  }

  // ---------- turning on / off ----------
  function setVoice(i: number | undefined) {
    const p = host.prefs();
    const wasOn = active();
    if (i === undefined) {
      if (wasOn) {
        // Restore what My Voice changed: shown tracks, piano tracks, mute/solo; volumes back to normal.
        const sv = opts().saved ?? {};
        p.trackView = sv.trackView ?? 'all';
        p.pianoTracks = sv.pianoTracks;
        p.muted = sv.muted ?? [];
        p.solo = sv.solo ?? [];
      }
      p.myVoice = undefined;
      if (p.myVoiceOpts) {
        p.myVoiceOpts.saved = undefined;
        if (p.myVoiceOpts.loop) p.myVoiceOpts.loop.on = false;
      }
    } else {
      if (!wasOn) opts().saved = { trackView: p.trackView, pianoTracks: p.pianoTracks, muted: p.muted, solo: p.solo };
      p.myVoice = i;
      opts().pianoFollows ??= true;
      if (opts().pianoFollows) p.pianoTracks = [i];
      // A chosen voice can't be accompaniment.
      if (opts().accompaniment) opts().accompaniment = opts().accompaniment!.filter((x) => x !== i);
    }
    applyAll(true);
    host.persist();
  }

  function applyAll(render: boolean) {
    applyDisplay(render);
    applyVolumes();
    applyLoop(false);
    host.refreshMixer();
    updateButton();
    if (sheet.hidden === false) draw();
  }

  // ---------- sheet ----------
  const audioRow = h('div', { class: 'mv-audio' });
  const row = (label: string, ...ctrl: (Node | null)[]) =>
    h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, label), h('div', { class: 'sheet-ctrl wrap' }, ...ctrl));
  const section = (t: string) => h('div', { class: 'sheet-title small mv-section' }, t);
  const btn = (label: string, onclick: () => unknown, cls = 'btn') => h('button', { class: cls, onclick: () => void onclick() }, label);
  const toggleBtn = (label: string, on: boolean, onclick: () => void, aria?: string) =>
    h('button', { class: `btn mv-toggle${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': aria ?? label, onclick }, label);

  function slider(label: string, key: 'me' | 'others' | 'accomp') {
    const val = Math.round(balance()[key] * 100);
    const out = h('span', { class: 'val mv-val' }, `${val}%`);
    const input = h('input', { type: 'range', min: '0', max: key === 'me' ? '150' : '100', step: '5', value: String(val), 'aria-label': `${label} volume`, class: 'mv-slider' });
    input.addEventListener('input', () => {
      opts().balance = { ...balance(), [key]: Number(input.value) / 100 };
      out.textContent = `${input.value}%`;
      applyVolumes();
    });
    input.addEventListener('change', () => host.persist());
    return h('div', { class: 'mv-slider-row' }, h('div', { class: 'sheet-label' }, label), input, out);
  }

  function draw() {
    const s = host.score();
    updateButton();
    if (!s) {
      body.replaceChildren(h('p', { class: 'faint' }, 'Loading…'));
      return;
    }
    const voiceSel = h('select', { class: 'select', 'aria-label': 'My voice' });
    voiceSel.append(h('option', { value: '' }, 'None (off)'), ...s.tracks.map((t) => h('option', { value: String(t.index) }, host.trackLabel(t.index))));
    voiceSel.value = active() ? String(me()) : '';
    voiceSel.addEventListener('change', () => setVoice(voiceSel.value === '' ? undefined : Number(voiceSel.value)));
    const parts: (Node | null)[] = [row('My voice', voiceSel)];

    if (!active()) {
      parts.push(
        h(
          'p',
          { class: 'faint mv-intro' },
          'Optional, for choir practice: pick the part you sing to hear it louder than the others, show or highlight only your staff, loop a passage, hear your starting note, and share your part. Nothing changes until you pick a voice.',
        ),
      );
      body.replaceChildren(...parts.filter((x): x is Node => !!x));
      return;
    }
    const i = me()!;
    const p = host.prefs();
    const soloOn = (p.solo ?? []).length === 1 && p.solo![0] === i;
    const muteOn = (p.muted ?? []).includes(i);
    parts.push(
      row(
        'Listen',
        toggleBtn('Solo me', soloOn, () => {
          p.solo = soloOn ? [] : [i];
          p.muted = (p.muted ?? []).filter((x) => x !== i);
          host.refreshMixer();
          host.persist();
          draw();
        }),
        toggleBtn(
          'Hide me (karaoke)',
          muteOn,
          () => {
            p.muted = muteOn ? (p.muted ?? []).filter((x) => x !== i) : [...new Set([...(p.muted ?? []), i])];
            p.solo = (p.solo ?? []).filter((x) => x !== i);
            host.refreshMixer();
            host.persist();
            draw();
          },
          'Hide my voice (karaoke)',
        ),
      ),
      section('Balance'),
      slider('Me', 'me'),
      slider('Other voices', 'others'),
      slider('Accompaniment', 'accomp'),
    );
    const acc = accompaniment();
    const others = s.tracks.filter((t) => t.index !== i);
    if (others.length)
      parts.push(
        row(
          'Counts as accompaniment',
          ...others.map((t) =>
            toggleBtn(
              host.trackLabel(t.index),
              acc.has(t.index),
              () => {
                const next = new Set(accompaniment());
                if (next.has(t.index)) next.delete(t.index);
                else next.add(t.index);
                opts().accompaniment = [...next].sort((a, b) => a - b);
                applyVolumes();
                host.persist();
                draw();
              },
              `${host.trackLabel(t.index)} is accompaniment`,
            ),
          ),
        ),
      );

    const d = opts().display ?? 'all';
    const seg = (v: 'all' | 'mine' | 'highlight', label: string) =>
      h(
        'button',
        {
          class: `seg${d === v ? ' on' : ''}`,
          'aria-pressed': String(d === v),
          onclick: () => {
            opts().display = v;
            applyDisplay(true);
            host.refreshMixer();
            host.persist();
            draw();
          },
        },
        label,
      );
    parts.push(
      section('Display'),
      row('Staves', h('div', { class: 'segmented' }, seg('all', 'All'), seg('mine', 'Only mine'), seg('highlight', 'Mine + faded'))),
      row(
        'Options',
        toggleBtn('🎹 Piano follows me', !!opts().pianoFollows, () => {
          opts().pianoFollows = !opts().pianoFollows;
          p.pianoTracks = opts().pianoFollows ? [i] : opts().saved?.pianoTracks;
          piano.clearPlayback();
          host.refreshMixer();
          host.persist();
          draw();
        }),
        toggleBtn('📝 Lyrics only', host.isLyrics(), () => {
          host.setLyrics(!host.isLyrics());
          draw();
        }),
        toggleBtn('Large lyrics', !!opts().largeLyrics, () => {
          opts().largeLyrics = !opts().largeLyrics;
          applyDisplay(true);
          host.persist();
          draw();
        }),
      ),
    );
    const sw = h('span', { class: 'mv-swatch', style: `background:${trackColor(i)}` });
    if (opts().pianoFollows) parts.push(h('div', { class: 'hint faint mv-hint' }, sw, ` Your notes light up in this colour on the 🎹 keyboard.`));

    // Rehearse
    const n = s.masterBars.length;
    const l = (opts().loop ??= { from: 1, to: Math.min(n, 4), on: false, ramp: false });
    const num = (v: number, aria: string, onset: (x: number) => void) => {
      const inp = h('input', { type: 'number', class: 'mv-num', min: '1', max: String(n), value: String(v), 'aria-label': aria, inputmode: 'numeric' });
      inp.addEventListener('change', () => {
        onset(Math.max(1, Math.min(n, Math.round(Number(inp.value) || 1))));
        if (l.to < l.from) l.to = l.from;
        if (l.on) applyLoop(true);
        host.persist();
        draw();
      });
      return inp;
    };
    parts.push(
      section('Rehearse'),
      row(
        'Loop bars',
        num(l.from, 'Loop from bar', (x) => (l.from = x)),
        h('span', {}, '–'),
        num(l.to, 'Loop to bar', (x) => (l.to = x)),
        toggleBtn(l.on ? 'Loop on' : 'Loop off', l.on, () => {
          l.on = !l.on;
          applyLoop(true);
          host.persist();
          draw();
        }, 'Loop'),
      ),
      row(
        '',
        h('button', {
          class: 'link-btn',
          onclick: () => {
            const api = host.api();
            const bar = s.masterBars.findIndex((mb) => (api?.tickPosition ?? 0) < mb.start + mb.calculateDuration());
            l.from = bar >= 0 ? bar + 1 : 1;
            if (l.to < l.from) l.to = Math.min(n, l.from + 1);
            if (l.on) applyLoop(true);
            host.persist();
            draw();
          },
        }, 'Start at current bar'),
        toggleBtn(`Speed ramp ${Math.round(RAMP_START * 100)}% → 100%`, l.ramp, () => {
          l.ramp = !l.ramp;
          if (l.on) applyLoop(false);
          host.persist();
          draw();
        }, 'Speed ramp'),
      ),
      loopStatus,
      row('Starting pitch', btn('🎵 My note', playMyNote), btn('🎶 Chord', playChord)),
    );
    updateLoopStatus();

    // Share
    audioRow.replaceChildren(btn('🔊 Practice audio', practiceAudio));
    parts.push(
      section('Share my part'),
      h(
        'div',
        { class: 'sheet-ctrl wrap mv-share' },
        btn('🖼 Images of my part', () => {
          host.openSheet(null);
          host.openExportImages([i]);
        }),
        audioRow,
        btn('📄 Score for this voice', shareScore),
      ),
      h(
        'p',
        { class: 'hint faint', style: 'text-align:left' },
        'Practice audio: a WAV file with your voice loud and the others quieter (as balanced above). The score file is named after your voice; opening it in this app selects it as My Voice.',
      ),
    );
    body.replaceChildren(...parts.filter((x): x is Node => !!x));
  }

  return {
    button,
    sheet,
    updateButton,
    onFinished,
    setVoice,
    /** After the score is loaded (before the first render). */
    onScoreLoaded() {
      if (me() !== undefined && !active()) host.prefs().myVoice = undefined; // stale index
      applyDisplay(false);
      updateButton();
    },
    /** When the synth is ready: volumes and loop need the player. */
    onPlayerReady() {
      applyVolumes();
      applyLoop(false);
    },
    /** Set My Voice by track name (from a shared file name or a ?voice= link). */
    selectByName(name: string) {
      const s = host.score();
      if (!s) return false;
      const want = name.trim().toLowerCase();
      const i = s.tracks.findIndex((t) => host.trackLabel(t.index).trim().toLowerCase() === want);
      if (i < 0) return false;
      setVoice(i);
      return true;
    },
  };
}

/** 16-bit PCM WAV (mono when the source is stereo, to keep files small). */
function encodeWav(chunks: Float32Array[], channels: number, sampleRate: number): Blob {
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const frames = Math.floor(total / channels);
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, k) => v.setUint8(o + k, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + frames * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, frames * 2, true);
  let o = 44;
  let acc = 0;
  let k = 0;
  for (const c of chunks)
    for (let j = 0; j < c.length; j++) {
      acc += c[j];
      if (++k === channels) {
        const s = Math.max(-1, Math.min(1, acc / channels));
        v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        o += 2;
        acc = 0;
        k = 0;
      }
    }
  return new Blob([buf], { type: 'audio/wav' });
}
