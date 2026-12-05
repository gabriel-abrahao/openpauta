/**
 * Sheet trainer: the training screen. Entry point for the integration:
 *
 *   startSheetSession(host, level, { onExit, settings?, seed? }) -> { destroy() }
 *
 * `host` should be a block with a definite height (the session fills it as a flex column); `level` is a SheetLevel from
 * LEVELS or customLevel(cfg). Results are saved with saveResult() under level.key ('sheet:3').
 */
import './sheetTheme.css';
import '../ear/earTheme.css';
import '../ear/wheel.css';
import { createGenerator } from '../../sheettrainer/generator';
import { createJudge } from '../../sheettrainer/judge';
import type { Exercise, Judge, SheetLevel } from '../../sheettrainer/model';
import { midiName, keyboardRange, noteName } from '../../sheettrainer/pitch';
import { DEFAULT_SHEET_SETTINGS, loadSheetSettings, saveSheetSettings, type SheetSettings } from '../../sheettrainer/settings';
import { computeStars, saveResult } from '../../ear/progress';
import type { Comparison, Mistake } from '../../ear/types';
import { createProgressStrip, type ProgressStrip } from '../ear/progressStrip';
import { createKeyboard, type KeyboardView } from './keyboard';
import { createStaff, type EventState, type StaffView } from './staff';
import { openSheetOptions } from './optionsSheet';
import { playExercise, type Playback } from './playback';
import { startRhythmSession } from './rhythmSession';

export interface SheetSessionOpts {
  onExit(): void;
  /** Settings to start with (default: the stored ones). */
  settings?: SheetSettings;
  /** Fix the PRNG for reproducible exercises (tests). */
  seed?: number;
  /** Called after the result was stored. */
  onFinished?(r: { correct: number; total: number; comparison: Comparison }): void;
}
export interface SheetSession { destroy(): void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const exName = (ex: Exercise, i: number) => ex.events[i].notes.map((n) => noteName(n)).join('+');

export function startSheetSession(host: HTMLElement, level: SheetLevel, opts: SheetSessionOpts & { clock?: () => number }): SheetSession {
  if (level.rhythm) return startRhythmSession(host, level, opts);
  host.replaceChildren();
  const root = el('div', 'ear-root st-root');
  host.append(root);
  let s: SheetSettings = { ...(opts.settings ?? DEFAULT_SHEET_SETTINGS) };
  if (!opts.settings) void loadSheetSettings().then((v) => {
    if (destroyed) return;
    const wasOn = s.checkOn;
    s = v;
    if (results.length === 0 && total !== s.exerciseCount) { total = s.exerciseCount; strip.setTotal(total); if (s.checkOn) strip.set(0, 'current'); }
    if (wasOn !== s.checkOn && phase === 'play' && results.length === 0) beginExercise(false);
    applySettings();
    kb.setLabels(s.showKeyLabels);
  });
  let destroyed = false;
  let gen = createGenerator(level, opts.seed === undefined ? {} : { seed: opts.seed });

  // ---- header
  const top = el('div', 'st-top');
  const back = el('button', 'st-iconbtn', '←');
  back.type = 'button'; back.setAttribute('aria-label', 'Back'); back.dataset.act = 'back';
  back.onclick = () => { stopPlay(); opts.onExit(); };
  const title = el('div', 'st-title');
  title.append(el('span', 'st-title-main', level.n ? `Level ${level.n}` : 'Custom'), el('span', 'st-title-sub', level.title));
  const playBtn = el('button', 'st-iconbtn st-play', '▶');
  playBtn.type = 'button'; playBtn.setAttribute('aria-label', 'Play the sheet'); playBtn.dataset.act = 'play';
  const sw = el('button', 'st-check');
  sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.dataset.act = 'check';
  sw.append(el('span', 'st-check-label', 'Check'), el('span', 'st-check-pill'));
  const gear = el('button', 'st-iconbtn', '⚙');
  gear.type = 'button'; gear.setAttribute('aria-label', 'Options'); gear.dataset.act = 'options';
  top.append(back, title, playBtn, sw, gear);

  const stripHost = el('div', 'st-strip');
  const stage = el('div', 'st-stage');
  const card = el('div', 'ear-card st-card');
  const msg = el('div', 'st-msg');
  msg.setAttribute('aria-live', 'polite');
  const actions = el('div', 'st-actions');
  const hintBtn = el('button', 'ear-btn st-hint', 'Hint');
  hintBtn.type = 'button'; hintBtn.dataset.act = 'hint';
  const nextBtn = el('button', 'ear-btn primary big st-next', 'Next');
  nextBtn.type = 'button'; nextBtn.dataset.act = 'next'; nextBtn.hidden = true;
  actions.append(hintBtn, nextBtn);
  stage.append(card, msg, actions);
  const kbHost = el('div', 'st-kbhost');
  root.append(top, stripHost, stage, kbHost);

  const staff: StaffView = createStaff(card);
  const kb: KeyboardView = createKeyboard(kbHost);
  let strip: ProgressStrip = createProgressStrip(stripHost, s.exerciseCount);
  let total = s.exerciseCount;

  // ---- state
  let ex!: Exercise;
  let judge!: Judge;
  let evStates: EventState[] = [];
  let missEvents = new Set<number>();
  let wrongCount = 0;
  let hinted = false;
  let phase: 'play' | 'celebrate' | 'results' = 'play';
  let results: boolean[] = [];
  let mistakes: Mistake[] = [];
  let shown: string[] = [];             // human readable lines for the end screen
  let autoTimer = 0;
  let playAfter = 0;
  let pb: Playback | null = null;

  function stopPlay() {
    clearTimeout(playAfter);
    pb?.stop();
    pb = null;
    playBtn.textContent = '▶';
    playBtn.setAttribute('aria-pressed', 'false');
    playBtn.setAttribute('aria-label', 'Play the sheet');
  }
  function startPlay() {
    stopPlay();
    playBtn.textContent = '■';
    playBtn.setAttribute('aria-pressed', 'true');
    playBtn.setAttribute('aria-label', 'Stop');
    const mine = playExercise(ex, {
      onEvent: (i) => { staff.setPlaying(i); if (i >= 0) for (const n of ex.events[i].notes) kb.mark(n.midi, 'ok', 350); },
      onEnd: () => { if (pb === mine) stopPlay(); },
    });
    pb = mine;
  }
  playBtn.onclick = () => (pb?.playing ? stopPlay() : startPlay());

  const setStates = (st: EventState[]) => { evStates = st; st.forEach((v, i) => staff.setState(i, v)); };

  function layoutExercise() {
    staff.render(ex, { showNames: s.showNoteNames });
    const mids = ex.events.flatMap((e) => e.notes.map((n) => n.midi));
    kb.setRange(keyboardRange(ex), Math.min(...mids));
    kb.clearMarks();
    setStates(ex.events.map((_, i) => (s.checkOn && i === 0 ? 'current' : 'todo')));
  }

  function beginExercise(fresh: boolean) {
    clearTimeout(autoTimer);
    stopPlay();
    if (fresh) ex = gen.next();
    judge = createJudge(ex);
    missEvents = new Set();
    wrongCount = 0;
    hinted = false;
    phase = 'play';
    layoutExercise();
    nextBtn.hidden = !(!s.checkOn);
    nextBtn.textContent = 'New notes';
    hintBtn.hidden = !s.checkOn;
    msg.textContent = s.checkOn ? (ex.events[0].notes.length > 1 ? 'Play the notes together.' : 'Play the notes in order.') : 'Playground: nothing is checked.';
    msg.className = 'st-msg';
    card.classList.remove('celebrate');
    if (s.checkOn) strip.set(results.length, 'current');
  }

  function applySettings() {
    sw.setAttribute('aria-checked', String(s.checkOn));
    sw.classList.toggle('on', s.checkOn);
    root.classList.toggle('playground', !s.checkOn);
    kb.setLabels(s.showKeyLabels);
    if (ex) { staff.render(ex, { showNames: s.showNoteNames }); setStates(evStates); }
  }

  function vibrate() { if (s.vibrate) try { navigator.vibrate?.(35); } catch { /* ignore */ } }

  kb.onDown = (midi) => {
    if (destroyed || !s.checkOn || phase !== 'play') return;
    const r = judge.onKeyDown(midi, performance.now());
    if (r.status === 'wrong') {
      wrongCount++;
      missEvents.add(r.expectedIndex);
      if (wrongCount <= 3) {
        mistakes.push({ asked: exName(ex, r.expectedIndex), answered: midiName(midi) });
        shown.push(`Exercise ${results.length + 1}: ${midiName(midi)} instead of ${exName(ex, r.expectedIndex)}`);
      }
      kb.mark(midi, 'bad', 450);
      staff.flashWrong(r.expectedIndex);
      vibrate();
      msg.textContent = 'Not that key. Try again.';
      msg.className = 'st-msg bad';
    } else if (r.status === 'pending') {
      kb.mark(midi, 'ok', 500);
    } else {
      kb.mark(midi, 'ok', 500);
      kb.clearMarks('hint');
      evStates[r.expectedIndex] = missEvents.has(r.expectedIndex) ? 'miss' : 'done';
      if (!r.done) evStates[r.nextIndex] = 'current';
      setStates(evStates);
      msg.textContent = '';
      msg.className = 'st-msg';
      if (r.done) finishExercise();
    }
  };

  function finishExercise() {
    phase = 'celebrate';
    const ok = wrongCount === 0 && !hinted;
    results.push(ok);
    strip.set(results.length - 1, ok ? 'right' : 'wrong');
    msg.textContent = ok ? 'Nice!' : 'Done, with a slip.';
    msg.className = `st-msg ${ok ? 'good' : 'meh'}`;
    if (!reduced()) card.classList.add('celebrate');
    hintBtn.hidden = true;
    nextBtn.hidden = false;
    nextBtn.textContent = results.length >= total ? 'See results' : 'Next';
    nextBtn.focus({ preventScroll: true });
    if (s.autoPlay) playAfter = window.setTimeout(startPlay, 350);
    if (s.autoAdvance) autoTimer = window.setTimeout(next, s.autoPlay ? 1200 + ex.events.length * 700 : 1200);
  }

  function next() {
    if (destroyed) return;
    clearTimeout(autoTimer);
    if (!s.checkOn) { beginExercise(true); return; }
    if (phase === 'celebrate' && results.length >= total) { void showResults(); return; }
    if (phase === 'celebrate') beginExercise(true);
  }
  nextBtn.onclick = next;

  hintBtn.onclick = () => {
    if (phase !== 'play' || !s.checkOn) return;
    const ev = ex.events[judge.expectedIndex];
    if (!hinted) {
      hinted = true;
      mistakes.push({ asked: exName(ex, judge.expectedIndex), answered: 'hint' });
      shown.push(`Exercise ${results.length + 1}: used a hint on ${exName(ex, judge.expectedIndex)}`);
    }
    for (const n of ev.notes) kb.mark(n.midi, 'hint');
    kb.keyEl(ev.notes[0].midi)?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    msg.textContent = 'Press the glowing key.';
    msg.className = 'st-msg';
  };

  sw.onclick = () => {
    s = { ...s, checkOn: !s.checkOn };
    void saveSheetSettings({ checkOn: s.checkOn });
    if (phase === 'results') return;
    if (s.checkOn) {
      // restart the current exercise: a finished (already scored) one is taken back
      if (phase === 'celebrate') { results.pop(); strip.set(results.length, 'todo'); }
      beginExercise(false);
    } else {
      beginExercise(false);
    }
    applySettings();
  };

  gear.onclick = () => void openSheetOptions({ onChanged: (v) => {
    const countChanged = v.exerciseCount !== s.exerciseCount;
    s = { ...v, checkOn: s.checkOn };
    if (countChanged && results.length === 0) { total = s.exerciseCount; strip.setTotal(total); strip.set(0, 'current'); }
    applySettings();
  } });

  async function showResults() {
    phase = 'results';
    clearTimeout(autoTimer);
    stopPlay();
    const correct = results.filter(Boolean).length;
    const cmpP = saveResult({ key: level.key, date: new Date().toISOString(), correct, total: results.length, mistakes });
    const comparison = await cmpP;
    if (destroyed) return;
    opts.onFinished?.({ correct, total: results.length, comparison });
    const pct = (correct / results.length) * 100;
    const stars = computeStars(pct);
    const box = el('div', 'ear-root st-results');
    box.append(el('h2', 'ear-title', stars === 3 ? 'Perfect!' : stars >= 1 ? 'Well played' : 'Keep practising'));
    const st = el('span', 'ear-stars lg');
    st.dataset.n = String(stars);
    st.setAttribute('role', 'img'); st.setAttribute('aria-label', `${stars} of 3 stars`);
    st.append(el('i'), el('i'), el('i'));
    box.append(st, el('div', 'st-score', `${correct} of ${results.length} right`));
    const d = Math.round(Math.abs(comparison.deltaPercent));
    const text = comparison.kind === 'first' ? 'First time on this chapter.' : comparison.kind === 'better' ? `Better than last time (+${d} points).` : comparison.kind === 'worse' ? `A bit lower than last time (-${d} points).` : 'Same as last time.';
    const cmp = el('div', `st-compare ${comparison.kind}`, text);
    cmp.dataset.kind = comparison.kind;
    box.append(cmp);
    if (comparison.isBest && comparison.kind !== 'first') box.append(el('div', 'st-best', 'New personal best!'));
    if (shown.length) {
      const list = el('ul', 'st-mistakes');
      for (const t of shown.slice(0, 8)) list.append(el('li', '', t));
      if (shown.length > 8) list.append(el('li', '', `and ${shown.length - 8} more`));
      box.append(el('div', 'ear-muted', 'Slips'), list);
    }
    const row = el('div', 'st-endrow');
    const again = el('button', 'ear-btn primary big', 'Try again');
    again.type = 'button'; again.dataset.act = 'again';
    again.onclick = () => { restart(); };
    const done = el('button', 'ear-btn big', 'Done');
    done.type = 'button'; done.dataset.act = 'done';
    done.onclick = () => opts.onExit();
    row.append(again, done);
    box.append(row);
    stage.hidden = true; kbHost.hidden = true; stripHost.hidden = true;
    root.append(box);
  }

  function restart() {
    root.querySelector('.st-results')?.remove();
    stage.hidden = false; kbHost.hidden = false; stripHost.hidden = false;
    results = []; mistakes = []; shown = [];
    gen = createGenerator(level, {});
    total = s.exerciseCount;
    strip.destroy();
    strip = createProgressStrip(stripHost, total);
    beginExercise(true);
    applySettings();
  }

  // go
  applySettings();
  beginExercise(true);
  kb.setLabels(s.showKeyLabels);

  return {
    destroy() {
      destroyed = true;
      clearTimeout(autoTimer);
      stopPlay();
      kb.destroy(); staff.destroy(); strip.destroy();
      root.remove();
    },
  };
}
