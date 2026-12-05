/**
 * Ear session (intervals / chords): top bar, prompt, answer wheel, bottom sheet, Next pill, results.
 *
 *   startEarSession(host, { level, onExit, onNextLevel?, seed? }) -> { destroy() }
 *
 * `host` is a block with a definite height (the session fills it as a flex column). The question flow:
 * wheel animation -> play -> tap a wedge -> lock + states + sheet reveal + Next -> ... -> results (saved with saveResult).
 */
import './earTheme.css';
import './wheel.css';
import './training.css';
import { createEarAudio } from '../../ear/audio';
import { createGenerator, describeQuestion } from '../../ear/generator';
import { exerciseKey } from '../../ear/levels';
import { saveResult } from '../../ear/progress';
import { getSettings, loadSettings, onSettingsChanged } from '../../ear/settings';
import { createEarSheet } from '../../ear/sheet';
import { formatNote, getItem } from '../../ear/theory';
import type { EarAudio, EarSettings, EarSheet, LevelDef, Mistake, Question, QuestionGenerator, WheelItem } from '../../ear/types';
import { createProgressStrip, type ProgressStrip } from './progressStrip';
import { openEarOptions } from './optionsSheet';
import { showResults } from './results';
import { createWheel, type Wheel } from './wheel';

export interface EarSessionOpts {
  level: LevelDef;
  onExit(): void;
  /** Present when a following built-in level exists: the results screen then offers 'Next level'. */
  onNextLevel?(): void;
  /** Fixes the question sequence (tests, route ?seed=). */
  seed?: number;
}
export interface EarSession { destroy(): void }

/** Test hook (installed only when a seed is given): the current question and the audio engine of the session. */
export interface EarSessionDebug { question(): Question | null; phase(): string; audio: EarAudio }
declare global { interface Window { __earSession?: EarSessionDebug; __earAudio?: () => EarAudio } }

const AUTO_MS = 1400;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const GENERATOR_KEYS: (keyof EarSettings)[] = ['intervalPlay', 'chordPlay', 'inversions', 'register', 'sameKeyChance'];

export function startEarSession(host: HTMLElement, opts: EarSessionOpts): EarSession {
  const { level } = opts;
  const section = level.section;
  const key = exerciseKey(level);
  host.replaceChildren();
  const root = el('div', 'ear-root es-root');
  host.append(root);

  let s: EarSettings = getSettings();
  let destroyed = false;
  let phase: 'loading' | 'asking' | 'answered' | 'results' = 'loading';
  let token = 0;               // invalidates async work of a superseded question / run
  let runs = 0;
  let q: Question | null = null;
  let asked = 0;               // questions presented so far
  let correct = 0;
  let mistakes: Mistake[] = [];
  let total = s.exerciseCount;
  let gen: QuestionGenerator | null = null;
  let autoTimer: number | undefined;
  let resultsView: { destroy(): void } | null = null;
  let confirmEl: HTMLElement | null = null;

  const itemsOf = (): WheelItem[] => level.itemIds.map((id) => {
    const it = getItem(id)!;
    return { id, label: it.name, short: it.short, colorSlot: it.colorSlot };
  });
  const nameOf = (id: string) => getItem(id)?.name ?? id;

  const audio: EarAudio = (window.__earAudio ?? createEarAudio)();

  // ---- DOM
  const top = el('div', 'es-top');
  const exit = el('button', 'es-iconbtn', '✕');
  exit.type = 'button'; exit.dataset.act = 'exit'; exit.setAttribute('aria-label', 'Leave this round');
  const stripHost = el('div', 'es-strip');
  const gear = el('button', 'es-iconbtn', '⚙');
  gear.type = 'button'; gear.dataset.act = 'options'; gear.setAttribute('aria-label', 'Options');
  top.append(exit, stripHost, gear);
  const prompt = el('div', 'es-prompt', section === 'intervals' ? 'Which interval do you hear?' : 'Which chord do you hear?');
  prompt.dataset.role = 'prompt';
  const wheelHost = el('div', 'es-wheel');
  const bottom = el('div', 'es-bottom');
  const sheetHost = el('div', 'es-sheet');
  const plain = el('div', 'es-plain');
  plain.hidden = true;
  const foot = el('div', 'es-foot wait');
  const nextBtn = el('button', 'ear-btn primary big', 'Next');
  nextBtn.type = 'button'; nextBtn.dataset.act = 'next';
  foot.append(nextBtn);
  bottom.append(sheetHost, plain, foot);
  root.append(top, prompt, wheelHost, bottom);

  let strip: ProgressStrip = createProgressStrip(stripHost, total);
  let sheet: EarSheet | null = null;
  const ensureSheet = () => { if (!sheet && !s.hideSheet) sheet = createEarSheet(sheetHost); return sheet; };
  const wheel: Wheel = createWheel(wheelHost, {
    items: itemsOf(), labels: s.wheelLabels,
    onPick: (id) => answer(id),
    onReplay: () => replay(),
  });

  function applySheetMode() {
    sheetHost.hidden = s.hideSheet;
    plain.hidden = !s.hideSheet;
    if (s.hideSheet) {
      sheet?.destroy(); sheet = null;
      showPlain(phase === 'answered' ? q : null);
    } else {
      ensureSheet()?.clear();
      if (phase === 'answered' && q) sheet?.reveal(q, describeQuestion(q));
    }
  }
  function showPlain(question: Question | null) {
    plain.replaceChildren();
    if (!question) { plain.append(el('div', 'hint', 'No staff: listen, then answer.')); return; }
    const names = el('div', 'names', question.notes.map(formatNote).join('  '));
    plain.append(names, el('div', 'cap', describeQuestion(question)));
  }

  function newGenerator(seedOffset: number) {
    gen = createGenerator({
      section, itemIds: level.itemIds, settings: s,
      ...(opts.seed !== undefined ? { seed: (opts.seed + seedOffset) >>> 0 } : {}),
    });
  }

  // ---- audio
  // True from the moment a question is set until its first sound has been requested (a replay tap then would double it).
  let intro = false;
  async function playCurrent() {
    if (!q || destroyed) return;
    const my = token;
    wheel.setCenter({ kind: 'playing' });
    try { await audio.play(q, s); } catch { /* sound unavailable: the wheel still works */ }
    if (destroyed || my !== token) return;
    wheel.setCenter({ kind: 'replay' });
  }
  function replay() {
    if (phase === 'loading' || phase === 'results' || intro) return;
    void playCurrent();
  }

  // ---- flow
  async function begin() {
    const my = ++token;
    phase = 'loading';
    s = await loadSettings();
    if (destroyed || my !== token) return;
    total = s.exerciseCount;
    asked = 0; correct = 0; mistakes = [];
    strip.destroy();
    strip = createProgressStrip(stripHost, total);
    newGenerator(runs * 7919);
    wheel.setLabels(s.wheelLabels);
    applySheetMode();
    void audio.preload(s.instrument).catch(() => {});
    wheel.lock(true);
    wheel.resetStates();
    foot.classList.add('wait');
    await ask(true);
  }

  async function ask(first: boolean) {
    const my = ++token;
    clearTimeout(autoTimer);
    audio.stop();
    q = gen!.next();
    asked = q.index + 1;
    phase = 'asking';
    intro = true;
    strip.set(q.index, 'current');
    wheel.lock(true);
    foot.classList.add('wait');
    if (s.hideSheet) showPlain(null); else ensureSheet()?.clear();
    wheel.setCenter({ kind: 'replay' });
    if (first) await wheel.enter(); else await wheel.swap(itemsOf());
    if (destroyed || my !== token) return;
    wheel.lock(false);
    intro = false;
    await playCurrent();
  }

  function answer(id: string) {
    if (phase !== 'asking' || !q) return;
    phase = 'answered';
    clearTimeout(autoTimer);
    wheel.lock(true);
    const ok = id === q.itemId;
    if (ok) correct++;
    else mistakes.push({ asked: q.itemId, answered: id });
    wheel.setState(id, ok ? 'right' : 'wrong');
    if (!ok) {
      wheel.setState(q.itemId, 'missed');
      if (s.vibrate) { try { navigator.vibrate?.(90); } catch { /* unsupported */ } }
    }
    for (const it of level.itemIds) if (it !== id && it !== q.itemId) wheel.setState(it, 'dim');
    strip.set(q.index, ok ? 'right' : 'wrong');
    root.dataset.last = ok ? 'right' : 'wrong';
    const cap = describeQuestion(q);
    if (s.hideSheet) showPlain(q); else ensureSheet()?.reveal(q, cap);
    const last = asked >= total;
    nextBtn.textContent = last ? 'See results' : 'Next';
    foot.classList.remove('wait');
    if (ok && s.autoAdvance) {
      const my = token;
      autoTimer = window.setTimeout(() => { if (my === token && phase === 'answered' && !document.hidden) advance(); }, AUTO_MS);
    }
  }

  function advance() {
    if (phase !== 'answered') return;
    clearTimeout(autoTimer);
    audio.stop();
    if (asked >= total) void finish();
    else void ask(false);
  }
  nextBtn.onclick = advance;

  async function finish() {
    phase = 'results';
    const my = ++token;
    wheel.lock(true);
    const res = { key, date: new Date().toISOString(), correct, total: asked, mistakes: mistakes.slice() };
    let comparison;
    try { comparison = await saveResult(res); } catch { comparison = { kind: 'first' as const, deltaPercent: 0, isBest: false }; }
    if (destroyed || my !== token) return;
    resultsView = showResults(root, {
      correct, total: asked, comparison, mistakes: res.mistakes, nameOf,
      onAgain: () => { resultsView?.destroy(); resultsView = null; runs++; void begin(); },
      ...(opts.onNextLevel ? { onNext: () => opts.onNextLevel!() } : {}),
      onBack: () => opts.onExit(),
    });
  }

  // ---- top bar
  function leave() {
    audio.stop();
    opts.onExit();
  }
  exit.onclick = () => {
    if (phase === 'results' || asked === 0 || (asked === 1 && phase === 'asking')) return leave();
    if (confirmEl) return;
    confirmEl = el('div', 'es-confirm');
    const box = el('div');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-label', 'Leave this round?');
    const stay = el('button', 'ear-btn primary block', 'Keep practising');
    stay.type = 'button'; stay.dataset.act = 'stay';
    const go = el('button', 'ear-btn block', 'Leave');
    go.type = 'button'; go.dataset.act = 'leave';
    stay.onclick = () => { confirmEl?.remove(); confirmEl = null; };
    go.onclick = () => { confirmEl?.remove(); confirmEl = null; leave(); };
    box.append(el('h2', 'ear-subtitle', 'Leave this round?'), el('p', '', 'Your answers so far will not be saved.'), stay, go);
    confirmEl.append(box);
    confirmEl.addEventListener('click', (e) => { if (e.target === confirmEl) stay.click(); });
    root.append(confirmEl);
    stay.focus();
  };
  gear.onclick = () => void openEarOptions({ section });

  const offSettings = onSettingsChanged((n) => {
    const prev = s;
    s = n;
    if (n.wheelLabels !== prev.wheelLabels) wheel.setLabels(n.wheelLabels);
    if (n.hideSheet !== prev.hideSheet) applySheetMode();
    if (n.instrument !== prev.instrument) void audio.preload(n.instrument).catch(() => {});
    if (n.exerciseCount !== prev.exerciseCount && asked <= 1 && phase === 'asking' && correct + mistakes.length === 0) {
      total = n.exerciseCount;
      strip.destroy();
      strip = createProgressStrip(stripHost, total);
      strip.set(0, 'current');
    }
    if (GENERATOR_KEYS.some((k) => n[k] !== prev[k]) && phase !== 'results') newGenerator(runs * 7919 + 101 * asked + 13);
  });

  // Backgrounded: stop the sound, hold the auto-advance.
  const onVis = () => { if (document.hidden) { audio.stop(); clearTimeout(autoTimer); wheel.setCenter({ kind: 'replay' }); } };
  document.addEventListener('visibilitychange', onVis);

  if (opts.seed !== undefined) window.__earSession = { question: () => q, phase: () => phase, audio };

  void begin();

  return {
    destroy() {
      destroyed = true;
      token++;
      clearTimeout(autoTimer);
      offSettings();
      document.removeEventListener('visibilitychange', onVis);
      audio.stop();
      audio.destroy();
      resultsView?.destroy();
      sheet?.destroy();
      wheel.destroy();
      strip.destroy();
      document.querySelectorAll('.eo-scrim, .eo-sheet').forEach((n) => n.remove());
      if (window.__earSession?.audio === audio) delete window.__earSession;
      root.remove();
    },
  };
}
