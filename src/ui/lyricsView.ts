/**
 * "Lyrics only" view: the lyrics of one track as large text lines, for singers who know their
 * notes. Lines follow musical phrases (rests, punctuation), start with a small bar number,
 * the current syllable is highlighted during playback and kept in view, tapping a word seeks.
 *
 * Text and timing come from alphaTab's beats (beat.lyrics per verse). alphaTab drops MusicXML's
 * <syllabic> info, so it is read from the MusicXML itself to join syllables into words.
 *
 * Verses: chips "1 2 3 … All". "All" (prefs.lyricsVerse = -1, the default from 3 verses on) stacks
 * the verses under each other per line, as printed in hymnals and shanty books; the syllables on
 * the sounding beat are highlighted in every verse.
 */
import * as alphaTab from '@coderline/alphatab';
import type { ScorePrefs } from '../library/db';
import { h } from './dom';

export interface LyricsHost {
  api(): alphaTab.AlphaTabApi | null;
  score(): alphaTab.model.Score | null;
  /** Plain MusicXML text of the score (for syllable hyphenation), or null. */
  musicXml(): string | null;
  prefs(): ScorePrefs;
  persist(): void;
  trackLabel(i: number): string;
}

type Syllabic = 'single' | 'begin' | 'middle' | 'end';
interface Syl {
  text: string;
  syllabic: Syllabic;
  beat: alphaTab.model.Beat;
  key: number; // bar index * 1e7 + start within bar: score order
  verse: number;
  el?: HTMLElement;
}

/** prefs.lyricsVerse value for "all verses stacked". */
const ALL_VERSES = -1;

const FONT_KEY = 'smp.lyricsFont';
const FONT_SIZES = [16, 18, 20, 23, 26, 30, 34, 40, 48];
const HALF_NOTE = 1920; // ticks (960 per quarter)

function fontSize(): number {
  const v = Number(localStorage.getItem(FONT_KEY));
  return FONT_SIZES.includes(v) ? v : 23;
}

/** Lyric syllables per part and verse (lyric number), in document order, from the MusicXML. */
function xmlSyllables(xml: string | null): { text: string; syllabic: Syllabic }[][][] {
  if (!xml) return [];
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch {
    return [];
  }
  const parts: { text: string; syllabic: Syllabic }[][][] = [];
  for (const part of Array.from(doc.getElementsByTagName('part'))) {
    const verseIndex = new Map<string, number>(); // lyric number → line index (order of first appearance, like alphaTab)
    const verses: { text: string; syllabic: Syllabic }[][] = [];
    for (const lyric of Array.from(part.getElementsByTagName('lyric'))) {
      const num = lyric.getAttribute('number') ?? '';
      if (!verseIndex.has(num)) verseIndex.set(num, verseIndex.size);
      const vi = verseIndex.get(num)!;
      let text = '';
      for (const c of Array.from(lyric.children)) {
        if (c.localName === 'text') text = text ? `${text} ${c.textContent ?? ''}` : (c.textContent ?? '');
        else if (c.localName === 'elision') text += c.textContent ?? '';
      }
      const syl = (lyric.getElementsByTagName('syllabic')[0]?.textContent?.trim() ?? 'single') as Syllabic;
      (verses[vi] ??= []).push({ text, syllabic: ['single', 'begin', 'middle', 'end'].includes(syl) ? syl : 'single' });
    }
    parts.push(verses);
  }
  return parts;
}

export function createLyricsView(host: LyricsHost) {
  const trackSel = h('select', { class: 'select', 'aria-label': 'Lyrics of track' });
  const verseSel = h('div', { class: 'verse-chips', role: 'radiogroup', 'aria-label': 'Verse' });
  const smaller = h('button', { class: 'icon-btn', 'aria-label': 'Smaller text' }, 'A−');
  const larger = h('button', { class: 'icon-btn', 'aria-label': 'Larger text' }, 'A+');
  const lines = h('div', { class: 'lyrics-lines' });
  const el = h(
    'div',
    { class: 'lyrics-view', hidden: true },
    h('div', { class: 'lyrics-bar' }, trackSel, verseSel, h('span', { class: 'lyrics-spacer' }), smaller, larger),
    lines,
  );

  let syls: Syl[] = [];
  let byBeat = new Map<alphaTab.model.Beat, number>();
  let sameBeat = new Map<alphaTab.model.Beat, Syl[]>(); // all verses' syllables on a beat
  let current = -1;
  let lit: Syl[] = [];
  let track = -1;
  let xmlCache: ReturnType<typeof xmlSyllables> | null = null;

  const applyFont = () => el.style.setProperty('--lyrics-size', `${fontSize()}px`);
  const stepFont = (dir: number) => {
    const i = Math.max(0, Math.min(FONT_SIZES.length - 1, FONT_SIZES.indexOf(fontSize()) + dir));
    try {
      localStorage.setItem(FONT_KEY, String(FONT_SIZES[i]));
    } catch {
      /* ignore */
    }
    applyFont();
    scrollToCurrent(false);
  };
  smaller.addEventListener('click', () => stepFont(-1));
  larger.addEventListener('click', () => stepFont(+1));
  applyFont();

  function tracksWithLyrics(s: alphaTab.model.Score): number[] {
    return s.tracks
      .filter((t) => t.staves.some((st) => st.bars.some((b) => b.voices.some((v) => v.beats.some((bt) => bt.lyrics?.some((x) => x?.trim()))))))
      .map((t) => t.index);
  }

  function verseCount(t: alphaTab.model.Track): number {
    let n = 0;
    for (const st of t.staves) for (const b of st.bars) for (const v of b.voices) for (const bt of v.beats) n = Math.max(n, bt.lyrics?.length ?? 0);
    return n;
  }

  /** The track to show: my voice if it has lyrics, else the chosen one, else the first with lyrics. */
  function pickTrack(withLyrics: number[]): number {
    const p = host.prefs();
    if (p.myVoice !== undefined && withLyrics.includes(p.myVoice)) return p.myVoice;
    if (p.lyricsTrack !== undefined && withLyrics.includes(p.lyricsTrack)) return p.lyricsTrack;
    return withLyrics[0] ?? -1;
  }

  function rebuild() {
    const s = host.score();
    lines.replaceChildren();
    syls = [];
    byBeat = new Map();
    current = -1;
    lit = [];
    if (!s) return;
    const withLyrics = tracksWithLyrics(s);
    track = pickTrack(withLyrics);
    trackSel.replaceChildren(...withLyrics.map((i) => h('option', { value: String(i) }, host.trackLabel(i))));
    trackSel.hidden = withLyrics.length < 2;
    if (track < 0) {
      verseSel.hidden = true;
      lines.append(h('p', { class: 'lyrics-empty' }, 'No lyrics in this score yet.'));
      return;
    }
    trackSel.value = String(track);
    const t = s.tracks[track];
    const verses = verseCount(t);
    const pref = host.prefs().lyricsVerse;
    // default: one verse for 1-2 verses, all stacked from 3 on (they are printed that way)
    const verse = pref === ALL_VERSES || (pref === undefined && verses >= 3) ? ALL_VERSES : Math.min(pref ?? 0, Math.max(0, verses - 1));
    const chip = (value: number, label: string, name: string) => {
      const b = h('button', { class: 'verse-chip', role: 'radio', 'aria-checked': String(value === verse), 'aria-label': name, 'data-verse': String(value) }, label);
      return b;
    };
    verseSel.replaceChildren(
      ...(verses >= 2 ? [h('span', { class: 'verse-chips-label', 'aria-hidden': 'true' }, 'Verse')] : []),
      ...Array.from({ length: verses }, (_v, i) => chip(i, String(i + 1), `Verse ${i + 1}`)),
      ...(verses >= 2 ? [chip(ALL_VERSES, 'All', 'All verses')] : []),
    );
    verseSel.hidden = verses < 2;
    const shown = verse === ALL_VERSES ? Array.from({ length: verses }, (_v, i) => i) : [verse];

    xmlCache ??= xmlSyllables(host.musicXml());
    for (const v of shown) {
      // Beats with a syllable for this verse, in score order (bar by bar, staff, voice).
      const beats: alphaTab.model.Beat[] = [];
      const bars = t.staves[0]?.bars.length ?? 0;
      for (let bi = 0; bi < bars; bi++)
        for (const st of t.staves)
          for (const vo of st.bars[bi]?.voices ?? [])
            for (const b of vo.beats) if (b.lyrics?.[v]?.trim()) beats.push(b);
      // Hyphenation from the MusicXML, matched by text in order.
      const xs = xmlCache[track]?.[v] ?? [];
      let j = 0;
      for (const b of beats) {
        const text = b.lyrics![v].trim();
        let syllabic: Syllabic = 'single';
        for (let k = j; k < Math.min(xs.length, j + 4); k++)
          if (xs[k].text.trim() === text) {
            syllabic = xs[k].syllabic;
            j = k + 1;
            break;
          }
        syls.push({ text, syllabic, beat: b, key: b.voice.bar.index * 1e7 + b.playbackStart, verse: v });
      }
    }
    syls.sort((a, b) => a.key - b.key || a.verse - b.verse);
    sameBeat = new Map();
    syls.forEach((sy, i) => {
      if (!byBeat.has(sy.beat)) byBeat.set(sy.beat, i);
      const l = sameBeat.get(sy.beat);
      if (l) l.push(sy);
      else sameBeat.set(sy.beat, [sy]);
    });

    // Lines: break after a rest of a half note or more, or after punctuation once a line has some words.
    // With all verses, the lines follow the first verse that has text on each beat and every verse
    // gets a row inside each line.
    const lead = syls.filter((sy, i) => i === 0 || syls[i - 1].key !== sy.key);
    const starts: number[] = []; // index into lead where a line starts
    const stacked = shown.length > 1;
    let sylsInLine = 0;
    for (let i = 0; i < lead.length; i++) {
      const sy = lead[i];
      const prev = lead[i - 1];
      const gap = prev ? sy.beat.absolutePlaybackStart - (prev.beat.absolutePlaybackStart + prev.beat.playbackDuration) : 0;
      const punct = prev && /[.,;:!?…]["'»”)]*$/.test(prev.text) && sylsInLine >= 6;
      const inWord = prev && (prev.syllabic === 'begin' || prev.syllabic === 'middle');
      // stacked verses rarely have punctuation in common: also end a line after a long note (phrase end)
      const held = stacked && prev && prev.beat.playbackDuration >= HALF_NOTE && sylsInLine >= 6;
      if (!starts.length || (!inWord && (gap >= HALF_NOTE || punct || held || sylsInLine >= (stacked ? 12 : 16)))) {
        starts.push(i);
        sylsInLine = 0;
      }
      sylsInLine++;
    }
    let si = 0;
    for (let li = 0; li < starts.length; li++) {
      const from = lead[starts[li]].key;
      const to = li + 1 < starts.length ? lead[starts[li + 1]].key : Infinity;
      const line = h('div', { class: 'lyrics-line' + (stacked ? ' stacked' : '') }, h('span', { class: 'lyrics-bar-no' }, String(lead[starts[li]].beat.voice.bar.index + 1)));
      lines.append(line);
      const rows = new Map<number, HTMLElement>();
      const lastWord = new Map<number, HTMLElement>();
      for (; si < syls.length && syls[si].key < to; si++) {
        const sy = syls[si];
        if (sy.key < from) continue;
        let row = rows.get(sy.verse);
        if (!row) {
          row = stacked ? h('div', { class: 'lyrics-verse' }, h('span', { class: 'lyrics-verse-no', 'aria-hidden': 'true' }, `${sy.verse + 1}.`)) : line;
          rows.set(sy.verse, row);
        }
        // previous syllable of the same verse
        let pi = si - 1;
        while (pi >= 0 && syls[pi].verse !== sy.verse) pi--;
        const prev = pi >= 0 ? syls[pi] : undefined;
        const inWord = prev && (prev.syllabic === 'begin' || prev.syllabic === 'middle');
        let wordEl = lastWord.get(sy.verse);
        if (!inWord || !wordEl) {
          wordEl = h('span', { class: 'lyrics-word' });
          row.append(wordEl, ' ');
          lastWord.set(sy.verse, wordEl);
        } else wordEl.append(h('span', { class: 'lyrics-hyphen', 'aria-hidden': 'true' }, '-'));
        const span = h('span', { class: 'lyrics-syl', 'data-i': String(si) }, sy.text);
        sy.el = span;
        wordEl.append(span);
      }
      if (stacked) for (const v of [...rows.keys()].sort((a, b) => a - b)) line.append(rows.get(v)!);
    }
  }

  // Tap a syllable to play from there.
  lines.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('.lyrics-syl') as HTMLElement | null;
    if (!t) return;
    const sy = syls[Number(t.dataset.i)];
    const api = host.api();
    if (!sy || !api) return;
    api.tickPosition = api.tickCache?.getBeatStart(sy.beat) ?? sy.beat.absolutePlaybackStart;
    setCurrent(Number(t.dataset.i), true);
  });

  trackSel.addEventListener('change', () => {
    host.prefs().lyricsTrack = Number(trackSel.value);
    host.persist();
    rebuild();
  });
  verseSel.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('.verse-chip') as HTMLElement | null;
    if (!b) return;
    host.prefs().lyricsVerse = Number(b.dataset.verse);
    host.persist();
    rebuild();
    requestAnimationFrame(() => scrollToCurrent(false));
  });

  function setCurrent(i: number, scroll: boolean) {
    if (i === current) return;
    for (const o of lit) {
      o.el?.classList.remove('now');
      o.el?.closest('.lyrics-line')?.classList.remove('now');
    }
    current = i;
    const sy = syls[i];
    lit = [];
    if (!sy?.el) return;
    // with stacked verses: the syllables of every verse on this beat
    lit = sameBeat.get(sy.beat) ?? [sy];
    for (const o of lit) o.el?.classList.add('now');
    sy.el.closest('.lyrics-line')?.classList.add('now');
    (window as unknown as { __lyricsNow?: unknown }).__lyricsNow = { i, text: sy.text, bar: sy.beat.voice.bar.index + 1 };
    if (scroll) scrollToCurrent(true);
  }

  function scrollToCurrent(smooth: boolean) {
    const line = syls[current]?.el?.closest('.lyrics-line') as HTMLElement | null;
    if (!line || el.hidden) return;
    const box = lines.getBoundingClientRect();
    const r = line.getBoundingClientRect();
    if (r.top < box.top + 8 || r.bottom > box.bottom - box.height * 0.35)
      lines.scrollTo({ top: lines.scrollTop + (r.top - box.top) - box.height * 0.3, behavior: smooth ? 'smooth' : 'auto' });
  }

  /** Follow playback: the syllable sounding at `tick` (or the last one before it, e.g. during a melisma). */
  function onPosition(tick: number) {
    if (el.hidden || !syls.length) return;
    const api = host.api();
    const res = api?.tickCache?.findBeat(new Set([track]), tick);
    if (!res) return;
    const b = res.beat;
    let i = byBeat.get(b);
    if (i === undefined) {
      const key = b.voice.bar.index * 1e7 + b.playbackStart;
      let lo = 0;
      let hi = syls.length - 1;
      i = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (syls[mid].key <= key) {
          i = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
    }
    if (i >= 0) setCurrent(i, true);
  }

  return {
    el,
    /** Show or hide; rebuilds the lines when shown. */
    show(on: boolean) {
      el.hidden = !on;
      if (on) {
        rebuild();
        requestAnimationFrame(() => scrollToCurrent(false));
      }
    },
    isShown: () => !el.hidden,
    rebuild() {
      if (!el.hidden) rebuild();
    },
    /** The MusicXML changed (new score); forget parsed syllables. */
    reset() {
      xmlCache = null;
    },
    onPosition,
  };
}
