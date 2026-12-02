import * as alphaTab from '@coderline/alphatab';
import { getScore, savePrefs, saveTrackNames, touchScore } from '../library/library';
import { openSplitSheet, undoSplit } from './splitSheet';
import { openExportSheet } from './exportImages';
import { createMyVoice } from './myVoice';
import { createLyricsView } from './lyricsView';
import { musicXmlText, playerBytes } from '../storage/exportScore';
import type { ScoreRecord } from '../library/db';
import type { ScorePrefs } from '../library/db';
import { formatSemitones, keyName, transposeFifths, type KeyInfo } from '../player/keys';
import { h, toast } from './dom';
import { piano, pianoButton, trackColor } from './piano';
import { sheetHandle } from './sheet';
import { createKeyNav } from './keyNav';
import { padAnacrusis } from '../score/anacrusis';

const ZOOMS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
/** Playback is stored as a ratio of the written tempo (prefs.speed); the UI shows and edits BPM. */
const MIN_SPEED = 0.25;
const MAX_SPEED = 2;
const BPM_STEP = 5;

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function step<T>(list: T[], cur: T, dir: number): T {
  let i = list.indexOf(cur);
  if (i < 0) i = list.findIndex((v) => v >= cur);
  if (i < 0) i = list.length - 1;
  return list[Math.max(0, Math.min(list.length - 1, i + dir))];
}

/** iOS: use the "playback" audio session so the silent switch doesn't mute Web Audio. */
function preferPlaybackAudioSession() {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try {
    if (nav.audioSession) nav.audioSession.type = 'playback';
  } catch {
    /* unsupported */
  }
}

export function renderScore(root: HTMLElement, route: string): () => void {
  // "<id>?voice=Alto" selects My Voice by track name (e.g. from a shared link on this device).
  const [id, query] = route.split('?');
  const voiceParam = new URLSearchParams(query ?? '').get('voice');
  let api: alphaTab.AlphaTabApi | null = null;
  let score: alphaTab.model.Score | null = null;
  let disposed = false;
  let prefs: ScorePrefs = {};
  let key: KeyInfo = { fifths: 0, minor: false };
  let seeking = false;
  const originalKeys = new WeakMap<object, number>();
  /** Track names as in the file; renames live in prefs.trackNames. */
  let originalNames: string[] = [];
  let edited = false; // tracks were split (undo available)
  let recData: Uint8Array | null = null;
  let recTitle = '';
  let recSubtitle: string | undefined;

  // ---------- elements ----------
  const title = h('h1', { class: 'score-heading' }, 'Loading…');
  const menuBtn = h('button', { class: 'icon-btn light', 'aria-label': 'Score settings', 'aria-expanded': 'false' }, '⚙');
  const status = h('div', { class: 'status' }, 'Loading score…');
  const surface = h('div', { class: 'at-surface' });
  const viewport = h('div', { class: 'score-viewport' }, surface);

  const playBtn = h('button', { class: 'play-btn', 'aria-label': 'Play', disabled: true }, '▶');
  const stopBtn = h('button', { class: 'icon-btn', 'aria-label': 'Stop', disabled: true }, '■');
  const timeEl = h('span', { class: 'time' }, '0:00 / 0:00');
  const seekBar = h('input', { type: 'range', class: 'seek', min: '0', max: '1', value: '0', step: '1', 'aria-label': 'Position', disabled: true });
  const loadInfo = h('span', { class: 'load-info faint' }, 'Loading sounds…');
  const mixerBtn = h('button', { class: 'icon-btn mixer-btn', 'aria-label': 'Tracks (mute/solo)', 'aria-expanded': 'false' }, '🎚');
  const transport = h(
    'footer',
    { class: 'transport' },
    stopBtn,
    playBtn,
    h('div', { class: 'transport-mid' }, seekBar, h('div', { class: 'transport-row' }, timeEl, loadInfo)),
    mixerBtn,
  );
  const mixerList = h('ul', { class: 'mixer' });
  const mixerSheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Tracks', hidden: true },
    sheetHandle({ id: 'mixer', onClose: () => openSheet(null) }),
    h('div', { class: 'sheet-title' }, 'Tracks'),
    mixerList,
  );
  const metroToggle = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Metronome' });
  const countInToggle = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Count-in' });
  const exportBtn = h('button', { class: 'btn', disabled: true }, 'Export images…');

  // Settings sheet
  const layoutPage = h('button', { class: 'seg', 'data-v': 'page' }, 'Page');
  const layoutHoriz = h('button', { class: 'seg', 'data-v': 'horizontal' }, 'Horizontal');
  const layoutLyrics = h('button', { class: 'seg', 'data-v': 'lyrics' }, 'Lyrics');
  const zoomOut = h('button', { class: 'icon-btn', 'aria-label': 'Zoom out' }, '−');
  const zoomIn = h('button', { class: 'icon-btn', 'aria-label': 'Zoom in' }, '+');
  const zoomVal = h('span', { class: 'val' }, '100%');
  const trackSelect = h('select', { class: 'select', 'aria-label': 'Tracks shown' });
  const trDown = h('button', { class: 'icon-btn', 'aria-label': 'Transpose down' }, '−');
  const trUp = h('button', { class: 'icon-btn', 'aria-label': 'Transpose up' }, '+');
  const trVal = h('span', { class: 'val' }, 'Original key');
  const trKey = h('div', { class: 'hint faint' }, '');
  const trReset = h('button', { class: 'link-btn' }, 'Reset');
  const spDown = h('button', { class: 'icon-btn', 'aria-label': 'Slower' }, '−');
  const spUp = h('button', { class: 'icon-btn', 'aria-label': 'Faster' }, '+');
  const spVal = h('input', { class: 'val tempo-input', type: 'number', inputmode: 'numeric', min: '10', max: '400', step: '1', 'aria-label': 'Tempo in beats per minute' }) as HTMLInputElement;
  const spUnit = h('span', { class: 'faint' }, 'BPM');
  const spHint = h('div', { class: 'hint faint' }, '');
  const spReset = h('button', { class: 'link-btn' }, 'Reset');

  const row = (label: string, ...ctrl: (Node | null)[]) =>
    h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, label), h('div', { class: 'sheet-ctrl' }, ...ctrl));

  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Score settings', hidden: true },
    sheetHandle({ id: 'scoreSettings', onClose: () => openSheet(null) }),
    row('View', h('div', { class: 'segmented' }, layoutPage, layoutHoriz, layoutLyrics)),
    row('Zoom', zoomOut, zoomVal, zoomIn),
    row('Show', trackSelect),
    row('Transpose', trDown, trVal, trUp, trReset),
    trKey,
    row('Tempo', spDown, spVal, spUnit, spUp, spReset),
    spHint,
    row('Metronome', metroToggle),
    row('Count-in', countInToggle),
    row('Export', exportBtn),
    h('div', { class: 'hint faint kbd-hint' }, 'Keyboard: ← → bar, Shift+← → note, Space play/pause'),
  );
  const scrim = h('div', { class: 'scrim', hidden: true });

  const lv = createLyricsView({
    api: () => api,
    score: () => score,
    musicXml: () => {
      if (!recData) return null;
      try {
        return musicXmlText({ data: recData.buffer } as ScoreRecord);
      } catch {
        return null;
      }
    },
    prefs: () => prefs,
    persist: () => persist(),
    trackLabel: (i) => trackLabel(i),
  });

  const mv = createMyVoice({
    api: () => api,
    score: () => score,
    prefs: () => prefs,
    persist: () => persist(),
    trackLabel: (i) => trackLabel(i),
    refreshMixer: () => {
      applyMixer();
      drawMixer();
      syncSheet();
      lv.rebuild();
    },
    isLyrics: () => prefs.layout === 'lyrics',
    setLyrics: (on) => applyLayout(on ? 'lyrics' : (prefs.layoutBeforeLyrics ?? 'page')),
    applyTrackView: () => applyTrackView(),
    openSheet: (w) => openSheet(w),
    openExportImages: (tracks) => openImageExport(tracks),
    record: () => getScore(id),
    baseSpeed: () => prefs.speed ?? 1,
  });

  root.replaceChildren(
    h('header', { class: 'topbar' }, h('a', { class: 'btn', href: '#/' }, '‹ Library'), title, mv.button, pianoButton(), menuBtn),
    h('main', { class: 'score-page' }, status, viewport, lv.el),
    transport,
    scrim,
    sheet,
    mixerSheet,
    mv.sheet,
  );

  // ---------- sheets ----------
  const openSheet = (which: HTMLElement | null) => {
    sheet.hidden = which !== sheet;
    mixerSheet.hidden = which !== mixerSheet;
    mv.sheet.hidden = which !== mv.sheet;
    scrim.hidden = !which;
    menuBtn.setAttribute('aria-expanded', String(which === sheet));
    mixerBtn.setAttribute('aria-expanded', String(which === mixerSheet));
  };
  menuBtn.addEventListener('click', () => openSheet(sheet.hidden !== false ? sheet : null));
  mixerBtn.addEventListener('click', () => openSheet(mixerSheet.hidden !== false ? mixerSheet : null));
  scrim.addEventListener('click', () => openSheet(null));

  const persist = () => void savePrefs(id, prefs);

  // ---------- mixer (mute / solo) ----------
  function applyMixer() {
    if (!api || !score) return;
    const muted = new Set(prefs.muted ?? []);
    const solo = new Set(prefs.solo ?? []);
    for (const t of score.tracks) {
      api.changeTrackMute([t], muted.has(t.index));
      api.changeTrackSolo([t], solo.has(t.index));
    }
  }

  function drawMixer() {
    if (!score) return;
    const muted = new Set(prefs.muted ?? []);
    const solo = new Set(prefs.solo ?? []);
    const anySolo = solo.size > 0;
    const rows: Node[] = score.tracks.map((t) => {
        const i = t.index;
        const audible = anySolo ? solo.has(i) : !muted.has(i);
        const toggle = (set: 'muted' | 'solo', label: string, on: boolean, cls: string) =>
          h(
            'button',
            {
              class: `ms-btn ${cls}${on ? ' on' : ''}`,
              'aria-pressed': String(on),
              'aria-label': `${label} ${t.name || `Track ${i + 1}`}`,
              onclick: () => {
                const s = new Set(prefs[set] ?? []);
                if (s.has(i)) s.delete(i);
                else s.add(i);
                prefs[set] = [...s].sort((a, b) => a - b);
                applyMixer();
                drawMixer();
                persist();
              },
            },
            label[0],
          );
        const renamed = !!prefs.trackNames?.[i];
        const nameEl = h(
          'button',
          { class: 'mixer-name', title: 'Rename track', 'aria-label': `Rename ${trackLabel(i)}` },
          trackLabel(i),
          h('span', { class: 'rename-icon', 'aria-hidden': 'true' }, ' ✎'),
        );
        nameEl.addEventListener('click', () => startRename(i, nameEl));
        return h(
          'li',
          { class: audible ? 'mixer-row' : 'mixer-row silent', style: `--voice:${trackColor(i)}` },
          h('span', { class: 'voice-dot', 'aria-hidden': 'true' }),
          nameEl,
          renamed
            ? h('button', { class: 'icon-btn small', title: `Back to "${originalNames[i]}"`, 'aria-label': `Reset name of ${trackLabel(i)}`, onclick: () => renameTrack(i, '') }, '↺')
            : null,
          pianoToggle(i),
          h('button', { class: 'icon-btn small split-btn', title: 'Split into voices…', 'aria-label': `Split ${trackLabel(i)}`, onclick: () => void openSplitSheet(id, i, trackLabel(i)) }, '⑂'),
          toggle('muted', 'Mute', muted.has(i), 'mute'),
          toggle('solo', 'Solo', solo.has(i), 'solo'),
        );
      });
    const anyRenamed = Object.keys(prefs.trackNames ?? {}).length > 0;
    const anyMuteSolo = !!(prefs.muted?.length || prefs.solo?.length);
    const resetRow =
      anyMuteSolo || anyRenamed
        ? h(
            'li',
            { class: 'mixer-reset' },
            !anyMuteSolo ? null : h(
              'button',
              {
                class: 'link-btn',
                onclick: () => {
                  prefs.muted = [];
                  prefs.solo = [];
                  applyMixer();
                  drawMixer();
                  persist();
                },
              },
              'Reset mute/solo',
            ),
            anyRenamed ? h('button', { class: 'link-btn', onclick: () => resetNames() }, 'Original names') : null,
          )
        : null;
    mixerList.replaceChildren(
      ...rows,
      ...(resetRow ? [resetRow] : []),
      ...(edited ? [h('li', { class: 'mixer-reset' }, h('button', { class: 'link-btn', onclick: () => void undoSplit(id) }, 'Undo split (original tracks)'))] : []),
      h('li', { class: 'mixer-hint faint' }, 'Tap a name to rename it. ⑂ splits a track into voices.'),
    );
  }

  // ---------- piano keyboard: which tracks light it up ----------
  /**
   * Semitones to add to played MIDI keys so the keyboard shows the pitch you hear:
   * alphaTab's synth applies our transposition (settings.notation.transpositionPitches)
   * per channel at note-on, after the midiEventsPlayed events are reported.
   */
  function transposeShift(): number {
    return prefs.transpose ?? 0;
  }
  /** Default: every track you can hear. */
  function pianoTracks(): Set<number> {
    if (!score) return new Set();
    if (prefs.pianoTracks) return new Set(prefs.pianoTracks);
    const muted = new Set(prefs.muted ?? []);
    const solo = new Set(prefs.solo ?? []);
    return new Set(score.tracks.map((t) => t.index).filter((i) => (solo.size ? solo.has(i) : !muted.has(i))));
  }
  function pianoToggle(i: number): HTMLElement {
    const on = pianoTracks().has(i);
    const b = h(
      'button',
      {
        class: `ms-btn piano-track${on ? ' piano-on' : ''}`,
        'aria-pressed': String(on),
        'aria-label': `Show ${trackLabel(i)} on the piano`,
        title: 'Light up the piano keyboard for this track',
        style: on ? `background:${trackColor(i)};border-color:${trackColor(i)}` : `border-color:${trackColor(i)}`,
        onclick: () => {
          const s = pianoTracks();
          if (s.has(i)) s.delete(i);
          else s.add(i);
          prefs.pianoTracks = [...s].sort((a, b) => a - b);
          piano.clearPlayback();
          drawMixer();
          persist();
        },
      },
      '🎹',
    );
    return b;
  }

  // ---------- track names ----------
  function trackLabel(i: number): string {
    return prefs.trackNames?.[i]?.trim() || originalNames[i] || `Track ${i + 1}`;
  }

  /** Put the current names on the score model (staff labels), the "Show" list and the library record. */
  function applyTrackNames(save: boolean) {
    if (!score) return;
    score.tracks.forEach((t, i) => {
      t.name = trackLabel(i);
      t.shortName = trackLabel(i);
    });
    const shown = trackSelect.value;
    trackSelect.replaceChildren(
      h('option', { value: 'all' }, `All tracks (${score.tracks.length})`),
      ...score.tracks.map((_t, i) => h('option', { value: String(i) }, trackLabel(i))),
    );
    trackSelect.value = shown || 'all';
    if (save) void saveTrackNames(id, prefs, score.tracks.map((_t, i) => trackLabel(i)));
    mv.updateButton();
    lv.rebuild();
  }

  function renameTrack(i: number, name: string) {
    const names = { ...(prefs.trackNames ?? {}) };
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean || clean === originalNames[i]) delete names[i];
    else names[i] = clean.slice(0, 60);
    prefs.trackNames = Object.keys(names).length ? names : undefined;
    applyTrackNames(true);
    drawMixer();
    api?.render();
  }

  function resetNames() {
    prefs.trackNames = undefined;
    applyTrackNames(true);
    drawMixer();
    api?.render();
  }

  function startRename(i: number, el: HTMLElement) {
    const input = h('input', { type: 'text', class: 'rename-input', 'aria-label': `New name for ${trackLabel(i)}`, maxlength: '60' });
    input.value = trackLabel(i);
    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) renameTrack(i, input.value);
      else drawMixer();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keep Escape/Space from closing the sheet or toggling playback
      if (e.key === 'Enter') commit(true);
      else if (e.key === 'Escape') commit(false);
    });
    input.addEventListener('blur', () => commit(true));
    el.replaceWith(input);
    input.focus();
    input.select();
  }

  // ---------- metronome / count-in ----------
  function applyClicks() {
    if (!api) return;
    api.metronomeVolume = prefs.metronome ? 1 : 0;
    api.countInVolume = prefs.countIn ? 1 : 0;
  }
  metroToggle.addEventListener('change', () => {
    prefs.metronome = metroToggle.checked;
    applyClicks();
    persist();
  });
  countInToggle.addEventListener('change', () => {
    prefs.countIn = countInToggle.checked;
    applyClicks();
    persist();
  });

  function syncSheet() {
    layoutPage.classList.toggle('on', (prefs.layout ?? 'page') === 'page');
    layoutHoriz.classList.toggle('on', prefs.layout === 'horizontal');
    layoutLyrics.classList.toggle('on', prefs.layout === 'lyrics');
    zoomVal.textContent = `${Math.round((prefs.zoom ?? 1) * 100)}%`;
    trackSelect.value = String(prefs.trackView ?? 'all');
    const t = prefs.transpose ?? 0;
    trVal.textContent = formatSemitones(t);
    trKey.textContent = t === 0 ? `Key: ${keyName(key)}` : `Key: ${keyName(key)} → ${keyName(key, t)}`;
    trReset.hidden = t === 0;
    const sp = prefs.speed ?? 1;
    const bpm = currentBpm();
    if (document.activeElement !== spVal) spVal.value = String(bpm);
    const written = baseTempo();
    spHint.textContent = Math.abs(sp - 1) < 1e-6
      ? `Written tempo: ${written} BPM`
      : `Written tempo: ${written} BPM · playing at ${Math.round(sp * 100)}%${hasTempoChanges() ? ' (tempo changes scale too)' : ''}`;
    spReset.hidden = Math.abs(sp - 1) < 1e-6;
    metroToggle.checked = !!prefs.metronome;
    countInToggle.checked = !!prefs.countIn;
  }

  function rerender() {
    if (!api) return;
    api.updateSettings();
    api.render();
  }

  function applyLayout(v: 'page' | 'horizontal' | 'lyrics') {
    const wasLyrics = prefs.layout === 'lyrics';
    if (v === 'lyrics' && !wasLyrics) prefs.layoutBeforeLyrics = prefs.layout === 'horizontal' ? 'horizontal' : 'page';
    prefs.layout = v;
    viewport.hidden = v === 'lyrics';
    lv.show(v === 'lyrics');
    if (v === 'lyrics') {
      if (score) status.hidden = true; // a hidden score may never report 'render finished'
      persist();
      syncSheet();
      mv.updateButton();
      return;
    }
    if (api) {
      api.settings.display.layoutMode = v === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
      viewport.classList.toggle('horizontal', v === 'horizontal');
      viewport.scrollTo(0, 0);
      rerender();
    }
    persist();
    syncSheet();
  }
  layoutPage.addEventListener('click', () => applyLayout('page'));
  layoutHoriz.addEventListener('click', () => applyLayout('horizontal'));
  layoutLyrics.addEventListener('click', () => applyLayout('lyrics'));

  function applyZoom(z: number) {
    prefs.zoom = z;
    if (api) {
      api.settings.display.scale = z;
      rerender();
    }
    persist();
    syncSheet();
  }
  zoomOut.addEventListener('click', () => applyZoom(step(ZOOMS, prefs.zoom ?? 1, -1)));
  zoomIn.addEventListener('click', () => applyZoom(step(ZOOMS, prefs.zoom ?? 1, +1)));

  function applyTrackView() {
    if (!api || !score) return;
    const v = prefs.trackView ?? 'all';
    const tracks = v === 'all' ? score.tracks : [score.tracks[v] ?? score.tracks[0]];
    api.renderTracks(tracks); // playback still includes all tracks
  }
  trackSelect.addEventListener('change', () => {
    prefs.trackView = trackSelect.value === 'all' ? 'all' : Number(trackSelect.value);
    applyTrackView();
    persist();
  });

  function applyTranspose(t: number, initial = false) {
    prefs.transpose = Math.max(-12, Math.min(12, t));
    if (api && score) {
      const t = prefs.transpose ?? 0;
      api.settings.notation.transpositionPitches = score.tracks.map(() => t);
      // alphaTab shifts the notes but not the key signatures; do that ourselves.
      for (const tr of score.tracks)
        for (const st of tr.staves)
          for (const bar of st.bars) {
            let orig = originalKeys.get(bar);
            if (orig === undefined) originalKeys.set(bar, (orig = Number(bar.keySignature)));
            bar.keySignature = transposeFifths(orig, t) as unknown as alphaTab.model.KeySignature;
          }
      if (!initial) {
        api.updateSettings();
        api.render();
        if (api.isReadyForPlayback) api.loadMidiForScore(); // regenerate MIDI at the new pitch
        piano.clearPlayback();
      }
    }
    if (!initial) persist();
    syncSheet();
  }
  trDown.addEventListener('click', () => applyTranspose((prefs.transpose ?? 0) - 1));
  trUp.addEventListener('click', () => applyTranspose((prefs.transpose ?? 0) + 1));
  trReset.addEventListener('click', () => applyTranspose(0));

  function applySpeed(s: number) {
    prefs.speed = s;
    if (api) api.playbackSpeed = s;
    persist();
    syncSheet();
  }
  function baseTempo(): number {
    return Math.round(score?.tempo || 120);
  }
  function hasTempoChanges(): boolean {
    return !!score?.masterBars.some((b, i) => i > 0 && b.tempoAutomations.length > 0);
  }
  function currentBpm(): number {
    return Math.round(baseTempo() * (prefs.speed ?? 1));
  }
  function applyBpm(bpm: number) {
    const base = baseTempo();
    const s = Math.min(MAX_SPEED, Math.max(MIN_SPEED, bpm / base));
    // Snap to exactly 1 when the written tempo is chosen, so "Reset" state is exact.
    applySpeed(Math.round(s * base) === base ? 1 : s);
  }
  spDown.addEventListener('click', () => {
    const b = currentBpm();
    applyBpm(b % BPM_STEP ? b - (b % BPM_STEP) : b - BPM_STEP);
  });
  spUp.addEventListener('click', () => {
    const b = currentBpm();
    applyBpm(b - (b % BPM_STEP) + BPM_STEP);
  });
  spVal.addEventListener('change', () => {
    const v = Number(spVal.value);
    if (Number.isFinite(v) && v > 0) applyBpm(v);
    else syncSheet();
  });
  spVal.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') spVal.blur();
  });
  spVal.addEventListener('blur', () => syncSheet());
  spReset.addEventListener('click', () => applySpeed(1));

  function openImageExport(tracks: number[]) {
    if (!score || !recData) return;
    openExportSheet({ title: recTitle, subtitle: recSubtitle, data: recData, prefs: { ...prefs }, trackLabels: score.tracks.map((_t, i) => trackLabel(i)) }, tracks);
  }
  exportBtn.addEventListener('click', () => {
    if (!score || !recData) return;
    openSheet(null);
    const v = prefs.trackView ?? 'all';
    openImageExport(v === 'all' ? score.tracks.map((_t, i) => i) : [v]);
  });

  // ---------- transport ----------
  playBtn.addEventListener('click', () => {
    preferPlaybackAudioSession();
    api?.playPause();
  });
  stopBtn.addEventListener('click', () => api?.stop());
  seekBar.addEventListener('input', () => {
    seeking = true;
  });
  seekBar.addEventListener('change', () => {
    if (api) api.tickPosition = Number(seekBar.value);
    seeking = false;
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || (e.target as HTMLElement)?.closest('input, select, textarea, button')) return;
    e.preventDefault();
    playBtn.click();
  };
  window.addEventListener('keydown', onKey);
  const nav = createKeyNav({
    api: () => api,
    score: () => score,
    tracksInView: () => {
      if (!score) return new Set<number>();
      const me = prefs.myVoice;
      if (me !== undefined && me < score.tracks.length) return new Set([me]);
      const v = prefs.trackView ?? 'all';
      return v === 'all' ? new Set(score.tracks.map((t) => t.index)) : new Set([score.tracks[v]?.index ?? 0]);
    },
    blocked: () => !scrim.hidden || !!document.querySelector('.sheet:not([hidden]), [role="dialog"]:not([hidden]), dialog[open], [aria-modal="true"]:not([hidden])'),
    reveal: () => {
      const c = surface.querySelector('.at-cursor-beat') as HTMLElement | null;
      if (!c || viewport.hidden) return;
      const v = viewport.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      const m = 48;
      if (r.top < v.top + m || r.bottom > v.bottom - m) viewport.scrollBy({ top: r.top - v.top - v.height * 0.3, behavior: 'auto' });
      if (r.left < v.left + m || r.right > v.right - m) viewport.scrollBy({ left: r.left - v.left - v.width * 0.3, behavior: 'auto' });
    },
  });
  window.addEventListener('keydown', nav.onKey);
  const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && openSheet(null);
  window.addEventListener('keydown', onEsc);

  // ---------- load ----------
  void (async () => {
    const rec = await getScore(id);
    edited = !!rec?.originalData;
    if (disposed) return;
    if (!rec) {
      title.textContent = 'Not found';
      status.textContent = 'This score is no longer in your library.';
      transport.hidden = true;
      menuBtn.hidden = true;
      return;
    }
    title.textContent = rec.title;
    recData = playerBytes(rec.data);
    recTitle = rec.title;
    recSubtitle = rec.subtitle;
    document.title = `${rec.title} · OpenPauta`;
    prefs = { ...(rec.prefs ?? {}) };
    if (prefs.zoom === undefined) prefs.zoom = window.innerWidth < 600 ? 0.8 : 1;
    viewport.classList.toggle('horizontal', prefs.layout === 'horizontal');
    void touchScore(id);

    api = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: new URL('font/', document.baseURI).href },
      display: {
        layoutMode: prefs.layout === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page,
        scale: prefs.zoom,
      },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
        soundFont: new URL('soundfont/sonivox.sf2', document.baseURI).href,
        scrollElement: viewport,
        scrollMode: alphaTab.ScrollMode.Continuous,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        enableElementHighlighting: true,
        enableUserInteraction: true, // tap a note/bar to seek
        scrollOffsetY: -40,
      },
    });
    const a = api;
    a.playbackSpeed = prefs.speed ?? 1;
    (window as unknown as { __scoreApi?: unknown }).__scoreApi = a; // for tests and debugging
    (window as unknown as { __padAnacrusis?: unknown }).__padAnacrusis = padAnacrusis;

    a.error.on((e) => {
      status.textContent = `Error: ${(e as Error).message ?? e}`;
      status.hidden = false;
    });
    a.renderFinished.on(() => {
      status.hidden = true;
    });
    a.scoreLoaded.on((s) => {
      score = s;
      // Title/subtitle edited in the library override the file's.
      s.title = recTitle;
      if (recSubtitle) s.subTitle = recSubtitle;
      originalNames = s.tracks.map((t, i) => t.name?.replace(/\u00a0/g, ' ').trim() || `Track ${i + 1}`);
      const bar = s.tracks[0]?.staves[0]?.bars[0];
      if (bar) key = { fifths: Number(bar.keySignature), minor: Number(bar.keySignatureType) === 1 };
      applyTrackNames(false);
      exportBtn.disabled = false;
      if (typeof prefs.trackView === 'number' && prefs.trackView >= s.tracks.length) prefs.trackView = 'all';
      applyTranspose(prefs.transpose ?? 0, true);
      mv.onScoreLoaded();
      a.updateSettings();
      syncSheet();
      applyTrackView();
      applyMixer();
      drawMixer();
      if (voiceParam && !mv.selectByName(voiceParam)) toast(`No track named "${voiceParam}" in this score`);
      if (prefs.layout === 'lyrics') {
        viewport.hidden = true;
        status.hidden = true;
        lv.show(true);
      }
    });
    a.soundFontLoad.on((e) => {
      if (e.total > 0) loadInfo.textContent = `Loading sounds ${Math.round((e.loaded / e.total) * 100)}%`;
    });
    a.playerReady.on(() => {
      loadInfo.textContent = '';
      playBtn.disabled = false;
      stopBtn.disabled = false;
      seekBar.disabled = false;
      applyMixer();
      applyClicks();
      mv.onPlayerReady();
    });
    // Light the piano keys for the selected tracks while playing.
    a.midiEventsPlayedFilter = [alphaTab.midi.MidiEventType.NoteOn, alphaTab.midi.MidiEventType.NoteOff];
    a.midiEventsPlayed.on((e) => {
      if (!piano.state.open) return;
      const show = pianoTracks();
      const shift = transposeShift();
      for (const ev of e.events) {
        if (!show.has(ev.track)) continue;
        const n = ev as unknown as { noteKey: number; noteVelocity?: number; data2?: number };
        const midi = n.noteKey + shift;
        if (midi < 0 || midi > 127) continue;
        const velocity = n.data2 ?? n.noteVelocity ?? 1;
        if (ev.type === alphaTab.midi.MidiEventType.NoteOn && velocity > 0) piano.playbackOn(ev.track, midi);
        else piano.playbackOff(ev.track, midi);
      }
    });
    a.playerStateChanged.on((e) => {
      const playing = e.state === alphaTab.synth.PlayerState.Playing;
      if (!playing) piano.clearPlayback();
      playBtn.textContent = playing ? '❚❚' : '▶';
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      playBtn.classList.toggle('playing', playing);
    });
    a.playerFinished.on(() => mv.onFinished());
    a.playerPositionChanged.on((e) => {
      lv.onPosition(e.currentTick);
      if (e.isSeek) piano.clearPlayback();
      timeEl.textContent = `${fmtTime(e.currentTime)} / ${fmtTime(e.endTime)}`;
      if (!seeking) {
        seekBar.max = String(Math.max(1, e.endTick));
        seekBar.value = String(e.currentTick);
      }
    });

    a.load(recData!);
    syncSheet();
  })().catch((e) => toast(`Could not open score: ${(e as Error).message}`));

  return () => {
    disposed = true;
    piano.clearPlayback();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keydown', nav.onKey);
    window.removeEventListener('keydown', onEsc);
    api?.destroy();
    api = null;
    document.title = 'OpenPauta';
  };
}
