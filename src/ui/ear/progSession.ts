/**
 * Chord progression session: top bar, prompt row (+ 'Hear the key'), answer slots, answer wheel, bottom sheet, Next pill,
 * results. One exercise = one progression; the user names the chords one by one (slots fill left to right). A wrong pick
 * reveals that slot (the right wedge turns green, the pick coral) and the exercise goes on; it counts as correct only when
 * every chord was right on the first try.
 *
 *   startProgSession(host, { level, onExit, onNextLevel?, seed? }) -> { destroy() }
 */
import './earTheme.css';
import './wheel.css';
import './training.css';
import './progression.css';
import { saveResult } from '../../ear/progress';
import { createProgAudio, type ProgAudio } from '../../ear/progressions/audio';
import { createProgressionGenerator } from '../../ear/progressions/generator';
import { fullName, numeralHtmlFor, numeralLabelFor, questionCaption, wheelItems } from '../../ear/progressions/labels';
import { getProgSettings, loadProgSettings, onProgSettingsChanged } from '../../ear/progressions/settings';
import type { ProgGenerator, ProgLevel, ProgQuestion, ProgSettings } from '../../ear/progressions/types';
import type { Mistake } from '../../ear/types';
import { openProgOptions } from './progOptions';
import { createProgSheet, type ProgSheet } from '../../ear/progressions/sheet';
import { createProgressStrip, type ProgressStrip } from './progressStrip';
import { showResults } from './results';
import { createWheel, type Wheel } from './wheel';

export interface ProgSessionOpts {
  level: ProgLevel;
  onExit(): void;
  onNextLevel?(): void;
  seed?: number;
}
export interface ProgSession { destroy(): void }

type SlotState = 'todo' | 'current' | 'given' | 'right' | 'wrong';
export interface ProgSessionDebug {
  question(): ProgQuestion | null;
  phase(): string;
  slot(): number;
  audio: ProgAudio;
}
declare global { interface Window { __progSession?: ProgSessionDebug; __progAudio?: () => ProgAudio } }

const AUTO_MS = 1400;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const GENERATOR_KEYS: (keyof ProgSettings)[] = ['register', 'voiceLeading', 'bassNote', 'length', 'sameKeyChance'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function startProgSession(host: HTMLElement, opts: ProgSessionOpts): ProgSession {
  const { level } = opts;
  host.replaceChildren();
  const root = el('div', 'ear-root es-root pg-root');
  host.append(root);

  let s: ProgSettings = getProgSettings();
  let destroyed = false;
  let phase: 'loading' | 'asking' | 'answered' | 'results' = 'loading';
  let token = 0;
  let runs = 0;
  let q: ProgQuestion | null = null;
  let asked = 0;
  let correct = 0;
  let mistakes: Mistake[] = [];
  let total = s.exerciseCount;
  let gen: ProgGenerator | null = null;
  let autoTimer: number | undefined;
  let stepTimer: number | undefined;
  let hintTimer: number | undefined;
  let resultsView: { destroy(): void } | null = null;
  let confirmEl: HTMLElement | null = null;
  let slots: SlotState[] = [];
  let cur = 0;
  let busy = false;
  /** True from the moment a question is set until its first sound has been requested (a replay/hear-key tap then would double it). */
  let intro = false;

  const nameOf = (id: string) => numeralLabelFor(id, level, s.minorFlat);
  const audio: ProgAudio = (window.__progAudio ?? createProgAudio)();

  // ---- DOM
  const top = el('div', 'es-top');
  const exit = el('button', 'es-iconbtn', '✕');
  exit.type = 'button'; exit.dataset.act = 'exit'; exit.setAttribute('aria-label', 'Leave this round');
  const stripHost = el('div', 'es-strip');
  const gear = el('button', 'es-iconbtn', '⚙');
  gear.type = 'button'; gear.dataset.act = 'options'; gear.setAttribute('aria-label', 'Options');
  top.append(exit, stripHost, gear);
  const promptRow = el('div', 'pg-promptrow');
  const prompt = el('div', 'es-prompt pg-prompt', 'Name each chord');
  prompt.dataset.role = 'prompt';
  const keyBtn = el('button', 'pg-keybtn', 'Hear the key');
  keyBtn.type = 'button'; keyBtn.dataset.act = 'hear-key';
  keyBtn.setAttribute('aria-label', 'Hear the key again');
  promptRow.append(prompt, keyBtn);
  const slotsEl = el('div', 'pg-slots');
  slotsEl.setAttribute('role', 'list');
  slotsEl.setAttribute('aria-label', 'The progression, chord by chord');
  const wheelHost = el('div', 'es-wheel');
  const bottom = el('div', 'es-bottom');
  const sheetHost = el('div', 'es-sheet pg-sheetbox');
  const plain = el('div', 'es-plain');
  plain.hidden = true;
  const foot = el('div', 'es-foot wait');
  const nextBtn = el('button', 'ear-btn primary big', 'Next');
  nextBtn.type = 'button'; nextBtn.dataset.act = 'next';
  foot.append(nextBtn);
  bottom.append(sheetHost, plain, foot);
  root.append(top, promptRow, slotsEl, wheelHost, bottom);

  let strip: ProgressStrip = createProgressStrip(stripHost, total);
  let sheet: ProgSheet | null = null;
  const ensureSheet = () => { if (!sheet && !s.hideSheet) sheet = createProgSheet(sheetHost); return sheet; };

  let wheel: Wheel = makeWheel();
  function makeWheel(): Wheel {
    const w = createWheel(wheelHost, {
      items: wheelItems(level, s.minorFlat, s.wheelLabels), labels: s.wheelLabels,
      onPick: (id) => answer(id),
      onReplay: () => replay(),
    });
    w.el.addEventListener('pointerdown', onWedgeDown);
    return w;
  }
  const crowded = () => level.itemIds.length > 8 && s.wheelLabels !== 'full';
  function onWedgeDown(e: Event) {
    if (crowded() || s.wheelLabels === 'full') return;      // the wheel shows the names itself
    const id = (e.target as Element).closest('.wedge')?.getAttribute('data-id');
    if (!id) return;
    showPrompt(fullName(id, level, s.minorFlat), 1500);
  }

  // ---- prompt line
  function idlePrompt(): string {
    if (phase === 'answered' && q) return `In ${q.keyName}`;
    if (q && phase === 'asking') return `Chord ${Math.min(cur + 1, q.ids.length)} of ${q.ids.length}`;
    return 'Name each chord';
  }
  function showPrompt(text: string, ms = 0) {
    prompt.textContent = text;
    clearTimeout(hintTimer);
    if (ms) hintTimer = window.setTimeout(() => { prompt.textContent = idlePrompt(); }, ms);
  }

  // ---- slots
  function firstGiven(): boolean {
    return s.firstGiven === 'on' || (s.firstGiven === 'auto' && level.firstGivenDefault);
  }
  function renderSlots() {
    slotsEl.replaceChildren();
    if (!q) return;
    q.ids.forEach((id, i) => {
      const st = slots[i];
      const b = el('div', `pg-slot ${st}`);
      b.setAttribute('role', 'listitem');
      b.dataset.i = String(i); b.dataset.state = st;
      const mark = el('span', 'pg-mark', st === 'right' ? '✓' : st === 'wrong' ? '✗' : st === 'given' ? '' : '');
      const num = el('span', 'pg-num');
      if (st === 'todo' || st === 'current') num.textContent = '?';
      else num.innerHTML = numeralHtmlFor(id, level, s.minorFlat);
      b.append(mark, num);
      const label = st === 'todo' || st === 'current' ? `chord ${i + 1}, not answered yet` : `chord ${i + 1}: ${nameOf(id)}, ${st === 'given' ? 'given' : st === 'right' ? 'correct' : 'missed'}`;
      b.setAttribute('aria-label', label);
      slotsEl.append(b);
    });
    slotsEl.style.setProperty('--n', String(q.ids.length));
    slotsEl.dataset.count = String(q.ids.length);
  }
  function setSlot(i: number, st: SlotState, pick?: string) {
    slots[i] = st;
    const b = slotsEl.children[i] as HTMLElement | undefined;
    if (!b) return;
    renderSlots();
    const nb = slotsEl.children[i] as HTMLElement | undefined;
    if (nb && pick && st === 'wrong') {
      const was = el('span', 'pg-was');
      was.innerHTML = `<i>you:</i> ${numeralHtmlFor(pick, level, s.minorFlat)}`;
      nb.append(was);
      nb.setAttribute('aria-label', `${nb.getAttribute('aria-label')}; you answered ${nameOf(pick)}`);
    }
    if (nb && !reduced() && nb.animate && (st === 'right' || st === 'wrong')) {
      nb.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)', offset: .4 }, { transform: 'scale(1)' }], { duration: 340, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    }
  }
  const picks: (string | undefined)[] = [];

  function applySheetMode() {
    sheetHost.hidden = s.hideSheet;
    plain.hidden = !s.hideSheet;
    if (s.hideSheet) {
      sheet?.destroy(); sheet = null;
      showPlain(phase === 'answered' ? q : null);
    } else {
      ensureSheet()?.clear();
      if (phase === 'answered' && q) revealSheet();
    }
  }
  function revealSheet() {
    if (!q) return;
    ensureSheet()?.reveal(q, questionCaption(q, level, s.minorFlat), q.ids.map((id) => numeralHtmlFor(id, level, s.minorFlat)));
  }
  function showPlain(question: ProgQuestion | null) {
    plain.replaceChildren();
    if (!question) { plain.append(el('div', 'hint', 'No staff: listen, then answer.')); return; }
    const nums = el('div', 'names');
    nums.innerHTML = question.ids.map((id) => numeralHtmlFor(id, level, s.minorFlat)).join('<span class="pg-sep"> · </span>');
    plain.append(nums, el('div', 'names sub', question.chords.map((c) => c.symbol).join('   ')), el('div', 'cap', questionCaption(question, level, s.minorFlat)));
  }

  function newGenerator(seedOffset: number) {
    gen = createProgressionGenerator({
      level, settings: s,
      ...(opts.seed !== undefined ? { seed: (opts.seed + seedOffset) >>> 0 } : {}),
    });
  }

  // ---- audio
  async function playCurrent(withKey: boolean) {
    if (!q || destroyed) return;
    const my = token;
    wheel.setCenter({ kind: 'playing' });
    if (withKey) showPrompt('First the key, then the progression');
    try { await audio.play(q, s, withKey); } catch { /* sound unavailable: the wheel still works */ }
    if (destroyed || my !== token) return;
    if (withKey) showPrompt(idlePrompt());
    wheel.setCenter({ kind: 'replay' });
  }
  function replay() {
    if (phase === 'loading' || phase === 'results' || intro) return;
    audio.stop();
    void playCurrent(false);
  }
  async function hearKey() {
    if (!q || phase === 'loading' || phase === 'results' || destroyed || intro) return;
    const my = token;
    keyBtn.classList.add('playing');
    wheel.setCenter({ kind: 'playing' });
    try { await audio.playKey(q, s); } catch { /* ignore */ }
    if (destroyed || my !== token) return;
    keyBtn.classList.remove('playing');
    wheel.setCenter({ kind: 'replay' });
  }
  keyBtn.onclick = () => void hearKey();

  // ---- flow
  async function begin() {
    const my = ++token;
    phase = 'loading';
    const prevFlat = s.minorFlat;
    s = await loadProgSettings();
    if (destroyed || my !== token) return;
    total = s.exerciseCount;
    asked = 0; correct = 0; mistakes = [];
    strip.destroy();
    strip = createProgressStrip(stripHost, total);
    newGenerator(runs * 7919);
    if (prevFlat !== s.minorFlat) rebuildWheel();
    wheel.setLabels(s.wheelLabels);
    applySheetMode();
    void audio.preload(s.instrument).catch(() => {});
    wheel.lock(true);
    wheel.resetStates();
    foot.classList.add('wait');
    await ask(true);
  }

  function rebuildWheel() {
    wheel.destroy();
    wheelHost.replaceChildren();
    wheel = makeWheel();
  }

  async function ask(first: boolean) {
    const my = ++token;
    clearTimeout(autoTimer); clearTimeout(stepTimer);
    audio.stop();
    q = gen!.next();
    asked++;
    phase = 'asking';
    busy = true;
    intro = true;
    picks.length = 0;
    const given = firstGiven() && q.ids.length > 1;
    slots = q.ids.map((_, i) => (given && i === 0 ? 'given' : 'todo'));
    cur = given ? 1 : 0;
    slots[cur] = 'current';
    renderSlots();
    keyBtn.classList.remove('playing');
    strip.set(asked - 1, 'current');
    wheel.lock(true);
    foot.classList.add('wait');
    root.dataset.last = '';
    showPrompt(idlePrompt());
    if (s.hideSheet) showPlain(null); else ensureSheet()?.clear();
    wheel.setCenter({ kind: 'replay' });
    if (first) await wheel.enter(); else await wheel.swap(wheelItems(level, s.minorFlat, s.wheelLabels));
    if (destroyed || my !== token) return;
    busy = false;
    wheel.lock(false);
    const withKey = s.playKey && q.keyChanged;
    intro = false;
    await playCurrent(withKey);
  }

  function answer(id: string) {
    if (phase !== 'asking' || !q || busy) return;
    const right = q.ids[cur];
    busy = true;
    wheel.lock(true);
    const ok = id === right;
    wheel.setState(id, ok ? 'right' : 'wrong');
    if (!ok) {
      wheel.setState(right, 'missed');
      mistakes.push({ asked: right, answered: id });
      if (s.vibrate) { try { navigator.vibrate?.(90); } catch { /* unsupported */ } }
    }
    for (const it of level.itemIds) if (it !== id && it !== right) wheel.setState(it, 'dim');
    picks[cur] = id;
    setSlot(cur, ok ? 'right' : 'wrong', ok ? undefined : id);
    const my = token;
    stepTimer = window.setTimeout(() => {
      if (destroyed || my !== token) return;
      cur++;
      wheel.resetStates();
      if (cur >= q!.ids.length) { finishQuestion(); return; }
      slots[cur] = 'current';
      setSlotCurrent();
      showPrompt(idlePrompt());
      busy = false;
      wheel.lock(false);
    }, ok ? (reduced() ? 120 : 520) : (reduced() ? 200 : 1050));
  }
  function setSlotCurrent() {
    const b = slotsEl.children[cur] as HTMLElement | undefined;
    if (!b) return;
    b.className = 'pg-slot current';
    b.dataset.state = 'current';
  }

  function finishQuestion() {
    if (!q) return;
    phase = 'answered';
    const ok = !slots.includes('wrong');
    if (ok) correct++;
    strip.set(asked - 1, ok ? 'right' : 'wrong');
    root.dataset.last = ok ? 'right' : 'wrong';
    showPrompt(idlePrompt());
    wheel.lock(true);
    for (const it of level.itemIds) wheel.setState(it, 'dim');
    if (s.hideSheet) showPlain(q); else revealSheet();
    nextBtn.textContent = asked >= total ? 'See results' : 'Next';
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
    const res = { key: level.key, date: new Date().toISOString(), correct, total: asked, mistakes: mistakes.slice() };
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
  function leave() { audio.stop(); opts.onExit(); }
  exit.onclick = () => {
    if (phase === 'results' || asked === 0 || (asked === 1 && phase === 'asking' && !mistakes.length && !slots.some((x) => x === 'right'))) return leave();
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
  gear.onclick = () => void openProgOptions({ level });

  const offSettings = onProgSettingsChanged((n) => {
    const prev = s;
    s = n;
    if (n.minorFlat !== prev.minorFlat) { rebuildWheel(); renderSlotsKeepState(); if (phase === 'answered') applySheetMode(); }
    else if (n.wheelLabels !== prev.wheelLabels) wheel.setLabels(n.wheelLabels);
    if (n.hideSheet !== prev.hideSheet) applySheetMode();
    if (n.instrument !== prev.instrument) void audio.preload(n.instrument).catch(() => {});
    if (n.exerciseCount !== prev.exerciseCount && asked <= 1 && phase === 'asking' && correct + mistakes.length === 0 && !slots.includes('right')) {
      total = n.exerciseCount;
      strip.destroy();
      strip = createProgressStrip(stripHost, total);
      strip.set(0, 'current');
    }
    if (GENERATOR_KEYS.some((k) => n[k] !== prev[k]) && phase !== 'results') newGenerator(runs * 7919 + 101 * asked + 13);
  });
  function renderSlotsKeepState() {
    renderSlots();
    slots.forEach((st, i) => {
      const nb = slotsEl.children[i] as HTMLElement | undefined;
      if (nb && st === 'wrong' && picks[i]) {
        const was = el('span', 'pg-was');
        was.innerHTML = `<i>you:</i> ${numeralHtmlFor(picks[i]!, level, s.minorFlat)}`;
        nb.append(was);
      }
    });
  }

  const onVis = () => { if (document.hidden) { audio.stop(); clearTimeout(autoTimer); wheel.setCenter({ kind: 'replay' }); keyBtn.classList.remove('playing'); } };
  document.addEventListener('visibilitychange', onVis);

  if (opts.seed !== undefined) window.__progSession = { question: () => q, phase: () => phase, slot: () => cur, audio };

  void begin();

  return {
    destroy() {
      destroyed = true;
      token++;
      clearTimeout(autoTimer); clearTimeout(stepTimer); clearTimeout(hintTimer);
      offSettings();
      document.removeEventListener('visibilitychange', onVis);
      audio.stop();
      audio.destroy();
      resultsView?.destroy();
      sheet?.destroy();
      wheel.destroy();
      strip.destroy();
      document.querySelectorAll('.eo-scrim, .eo-sheet').forEach((n) => n.remove());
      if (window.__progSession?.audio === audio) delete window.__progSession;
      root.remove();
    },
  };
}

