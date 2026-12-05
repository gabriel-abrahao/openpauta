/**
 * Sheet trainer, rhythm chapters: the training screen. Same entry point as the pitch session:
 *
 *   startRhythmSession(host, level, { onExit, settings?, seed?, onFinished?, clock? }) -> { destroy() }
 *
 * (startSheetSession() hands over to it when `level.rhythm` is set, so either can be used with RHYTHM_LEVELS /
 * customRhythmLevel(cfg).) Flow per exercise: the phrase is shown, the player taps Start, one bar of clicks and beat dots
 * counts in, beat 0 is the first note; the judge (rhythmJudge.ts) marks every press; when the last window has passed the
 * exercise is scored (pitch AND timing). With the Check switch off nothing is judged or recorded.
 * `clock` (default performance.now) is injectable so tests can drive time.
 */
import './sheetTheme.css';
import '../ear/earTheme.css';
import '../ear/wheel.css';
import { createGenerator } from '../../sheettrainer/generator';
import type { Exercise, SheetLevel } from '../../sheettrainer/model';
import { keyboardRange, midiName, noteName } from '../../sheettrainer/pitch';
import { clickBeats, whereIs } from '../../sheettrainer/rhythm';
import { createRhythmJudge, tendencyOf, type NoteTiming, type RhythmJudge, type RhythmJudgeResult } from '../../sheettrainer/rhythmJudge';
import { DEFAULT_SHEET_SETTINGS, loadSheetSettings, saveSheetSettings, type SheetSettings } from '../../sheettrainer/settings';
import { computeStars, saveResult } from '../../ear/progress';
import type { Comparison, Mistake } from '../../ear/types';
import { createProgressStrip, type ProgressStrip } from '../ear/progressStrip';
import { playTone, releaseTone } from '../piano';
import { createKeyboard, type KeyboardView } from './keyboard';
import { createStaff, type EventState, type StaffView } from './staff';
import { openRhythmOptions } from './rhythmOptions';
import { playExercise, type Playback } from './playback';
import { playClick } from './click';

export interface RhythmSessionOpts {
  onExit(): void;
  settings?: SheetSettings;
  seed?: number;
  onFinished?(r: { correct: number; total: number; comparison: Comparison }): void;
  /** Time source in ms (default performance.now). */
  clock?: () => number;
}
export interface RhythmSession { destroy(): void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ms = (v: number) => `${Math.round(Math.abs(v))} ms`;
const TENDENCY_TEXT = { rushing: 'You tend to rush: a little ahead of the beat.', dragging: 'You tend to drag: a little behind the beat.', steady: 'Steady: right on the beat.' } as const;

export function startRhythmSession(host: HTMLElement, level: SheetLevel, opts: RhythmSessionOpts): RhythmSession {
  host.replaceChildren();
  const root = el('div', 'ear-root st-root st-rhythm-root');
  host.append(root);
  const clock = opts.clock ?? (() => performance.now());
  let s: SheetSettings = { ...(opts.settings ?? DEFAULT_SHEET_SETTINGS) };
  let destroyed = false;
  if (!opts.settings) void loadSheetSettings().then((v) => {
    if (destroyed) return;
    const wasOn = s.checkOn;
    s = v;
    if (results.length === 0 && total !== s.exerciseCount) { total = s.exerciseCount; strip.setTotal(total); if (s.checkOn) strip.set(0, 'current'); }
    if (wasOn !== s.checkOn && phase === 'ready' && results.length === 0) beginExercise(false);
    applySettings();
  });
  let gen = createGenerator(level, opts.seed === undefined ? {} : { seed: opts.seed });
  const bpm = () => level.rhythmCustom ? level.rhythmCustom.bpm : s.rhythmBpm;
  const tier = level.rhythm?.tier ?? 1;

  // ---- header
  const top = el('div', 'st-top');
  const back = el('button', 'st-iconbtn', '←');
  back.type = 'button'; back.setAttribute('aria-label', 'Back'); back.dataset.act = 'back';
  back.onclick = () => { cancelTake(); stopPlay(); opts.onExit(); };
  const title = el('div', 'st-title');
  title.append(el('span', 'st-title-main', level.n ? `Rhythm ${level.n}` : 'Custom rhythm'), el('span', 'st-title-sub', level.title));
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
  const card = el('div', 'ear-card st-card st-rcard');
  const beatsRow = el('div', 'st-beats');
  beatsRow.setAttribute('aria-hidden', 'true');
  const msg = el('div', 'st-msg');
  msg.setAttribute('aria-live', 'polite');
  const actions = el('div', 'st-actions');
  const startBtn = el('button', 'ear-btn primary big st-start', 'Start');
  startBtn.type = 'button'; startBtn.dataset.act = 'start';
  const nextBtn = el('button', 'ear-btn primary big st-next', 'Next');
  nextBtn.type = 'button'; nextBtn.dataset.act = 'next'; nextBtn.hidden = true;
  actions.append(startBtn, nextBtn);
  stage.append(card, beatsRow, msg, actions);
  const kbHost = el('div', 'st-kbhost');
  const pad = el('button', 'st-tappad', 'TAP');
  pad.type = 'button'; pad.dataset.act = 'tappad'; pad.hidden = true;
  pad.setAttribute('aria-label', 'Tap pad');
  root.append(top, stripHost, stage, kbHost);

  const staff: StaffView = createStaff(card);
  const kb: KeyboardView = createKeyboard(kbHost);
  kb.clock = clock;
  kbHost.append(pad);
  let strip: ProgressStrip = createProgressStrip(stripHost, s.exerciseCount);
  let total = s.exerciseCount;

  // ---- state
  let ex!: Exercise;
  let judge: RhythmJudge | null = null;
  let evStates: EventState[] = [];
  let phase: 'ready' | 'countin' | 'take' | 'celebrate' | 'results' = 'ready';
  let results: boolean[] = [];
  let mistakes: Mistake[] = [];
  let shown: string[] = [];
  let timings: { err: number; res: number; tol: number }[] = [];   // every pressed note of the round
  let beatMsNow = 60000 / bpm();
  let loop = 0;
  let t0 = 0;
  let ticks: { t: number; accent: boolean; dot: number; kind: 'count' | 'take'; fired?: boolean }[] = [];
  let autoTimer = 0;
  let playAfter = 0;
  let pb: Playback | null = null;
  let dots: HTMLElement[] = [];

  const setStates = (st: EventState[]) => { evStates = st; st.forEach((v, i) => staff.setState(i, v)); };
  const freePlay = () => !s.checkOn;

  function stopPlay() {
    clearTimeout(playAfter);
    pb?.stop();
    pb = null;
    staff.setCursor(null);
    playBtn.textContent = '▶';
    playBtn.setAttribute('aria-pressed', 'false');
    playBtn.setAttribute('aria-label', 'Play the sheet');
  }
  function startPlay() {
    if (phase === 'countin' || phase === 'take') return;
    stopPlay();
    playBtn.textContent = '■';
    playBtn.setAttribute('aria-pressed', 'true');
    playBtn.setAttribute('aria-label', 'Stop');
    const mine = playExercise(ex, {
      bpm: bpm(), metronome: s.clickPlay,
      onEvent: (i) => { staff.setPlaying(i); if (i >= 0 && !ex.events[i].rest && !ex.events[i].tieFromPrev) kb.mark(ex.events[i].notes[0].midi, 'ok', 350); },
      onEnd: () => { if (pb === mine) stopPlay(); },
    });
    pb = mine;
  }
  playBtn.onclick = () => (pb?.playing ? stopPlay() : startPlay());

  function buildDots() {
    beatsRow.replaceChildren();
    dots = [];
    const n = Math.max(...(ex.bars ?? []).map((b) => b.num), 1);
    for (let k = 0; k < n; k++) { const d = el('i', 'st-beatdot'); d.dataset.k = String(k); dots.push(d); beatsRow.append(d); }
    beatsRow.classList.toggle('off', !s.showBeatDots);
  }
  const lightDot = (k: number, kind: 'count' | 'take', accent: boolean) => {
    dots.forEach((d, j) => { d.classList.toggle('on', j === k); d.classList.toggle('past', j < k); d.classList.toggle('accent', j === k && accent); d.dataset.kind = kind; });
  };

  function layoutExercise() {
    staff.render(ex, { showNames: s.showNoteNames });
    const mids = ex.events.flatMap((e) => e.notes.map((n) => n.midi));
    kb.setRange(keyboardRange(ex), Math.min(...mids));
    kb.clearMarks();
    setStates(ex.events.map(() => 'todo'));
    buildDots();
  }

  function cancelTake() {
    clearInterval(loop);
    loop = 0;
    judge = null;
  }

  function beginExercise(fresh: boolean) {
    clearTimeout(autoTimer);
    cancelTake();
    stopPlay();
    if (fresh) ex = gen.next();
    beatMsNow = 60000 / bpm();
    phase = 'ready';
    layoutExercise();
    staff.setCursor(null);
    startBtn.hidden = freePlay();
    startBtn.textContent = 'Start';
    startBtn.classList.add('primary');
    nextBtn.hidden = !freePlay();
    nextBtn.textContent = 'New phrase';
    msg.textContent = freePlay() ? 'Playground: nothing is checked.' : s.tapOnly ? 'Tap the rhythm. Press Start for the count-in.' : 'Play the keys in time. Press Start for the count-in.';
    msg.className = 'st-msg';
    card.classList.remove('celebrate');
    root.dataset.phase = freePlay() ? 'free' : 'ready';
    if (s.checkOn) strip.set(results.length, 'current');
    lightDot(-1, 'count', false);
  }

  function applySettings() {
    sw.setAttribute('aria-checked', String(s.checkOn));
    sw.classList.toggle('on', s.checkOn);
    root.classList.toggle('playground', !s.checkOn);
    kb.setLabels(s.showKeyLabels);
    pad.hidden = !s.tapOnly;
    kb.el.hidden = s.tapOnly;
    beatsRow.classList.toggle('off', !s.showBeatDots);
    if (ex) {
      const cur = evStates;
      staff.render(ex, { showNames: s.showNoteNames });
      setStates(cur);
    }
  }

  // ---- the take
  function startTake() {
    if (phase !== 'ready' || freePlay()) return;
    stopPlay();
    clearTimeout(autoTimer);
    const first = ex.bars![0];
    const cb = clickBeats(first);
    const ci = beatMsNow * cb;
    const startAt = clock();
    t0 = startAt + (s.countIn ? first.num * ci : beatMsNow);
    judge = createRhythmJudge(ex, { bpm: bpm(), tier, ...(s.tapOnly ? { tapOnly: true } : {}), ...(s.strictDuration ? { strictDuration: true } : {}) });
    judge.start(t0);
    ticks = [];
    if (s.countIn) for (let k = 0; k < first.num; k++) ticks.push({ t: t0 - (first.num - k) * ci, accent: k === 0 || (first.den === 8 && k === 3), dot: k, kind: 'count' });
    const endBeat = ex.bars![ex.bars!.length - 1].startBeat + ex.bars![ex.bars!.length - 1].beats;
    for (const b of ex.bars!) for (let k = 0; k < b.num; k++) {
      const beat = b.startBeat + k * clickBeats(b);
      if (beat < endBeat) ticks.push({ t: t0 + beat * beatMsNow, accent: k === 0 || (b.den === 8 && k === 3), dot: k, kind: 'take' });
    }
    ticks.sort((a, b) => a.t - b.t);
    phase = 'countin';
    root.dataset.phase = 'countin';
    startBtn.textContent = 'Stop';
    startBtn.classList.remove('primary');
    msg.textContent = s.countIn ? 'Count in…' : 'Get ready…';
    msg.className = 'st-msg';
    kb.clearMarks();
    setStates(ex.events.map(() => 'todo'));
    staff.clearAnnotations();
    loop = window.setInterval(frame, 16);
    frame();
  }

  function frame() {
    if (destroyed || !judge) return;
    const t = clock();
    for (const k of ticks) {
      if (k.fired || t < k.t) continue;
      k.fired = true;
      const fresh = t - k.t < 150;          // never play a burst of stale clicks
      if (fresh && ((k.kind === 'count') || s.clickTake)) playClick(k.accent);
      if (fresh && s.showBeatDots) lightDot(k.dot, k.kind, k.accent);
    }
    const beat = (t - t0) / beatMsNow;
    staff.setCursor(beat >= -0.001 ? beat : null);
    if (phase === 'countin' && t >= t0 - 1) {
      phase = 'take';
      root.dataset.phase = 'take';
      msg.textContent = '';
    }
    if (phase === 'take' || phase === 'countin') {
      const missed = judge.tick(t);
      for (const i of missed) {
        const ev = ex.events[i];
        if (ev.rest) continue;
        evStates[i] = 'miss';
        staff.setState(i, 'miss');
        staff.flashWrong(i);
      }
      if (judge.done) finishExercise();
    }
  }

  kb.onDown = (midi, t) => handleDown(midi, t);
  kb.onUp = (midi, t) => {
    if (destroyed || !judge || (phase !== 'take' && phase !== 'countin')) return;
    judge.onKeyUp(midi, t);
    if (judge.done) finishExercise();
  };
  // the tap pad sends middle C (any key counts in tap-only mode)
  const padDown = (e: PointerEvent) => {
    e.preventDefault();
    pad.classList.add('down');
    playTone(60);
    handleDown(60, clock());
  };
  const padUp = () => { if (pad.classList.contains('down')) { pad.classList.remove('down'); releaseTone(60); if (judge && (phase === 'take' || phase === 'countin')) judge.onKeyUp(60, clock()); } };
  pad.addEventListener('pointerdown', padDown);
  window.addEventListener('pointerup', padUp);

  function handleDown(midi: number, t: number) {
    if (destroyed || !s.checkOn || !judge || (phase !== 'take' && phase !== 'countin')) return;
    const r: RhythmJudgeResult = judge.onKeyDown(midi, t);
    if (r.status === 'pending') { kb.mark(midi, 'ok', 300); return; }
    if (r.status === 'correct') {
      kb.mark(midi, 'ok', 400);
      evStates[r.expectedIndex] = 'done';
      setStates(evStates);
      for (let k = r.expectedIndex + 1; k < ex.events.length && ex.events[k].tieFromPrev; k++) staff.setState(k, 'done');
      if (r.errorMs !== undefined) staff.annotate(r.expectedIndex, `${r.errorMs > 0 ? '+' : r.errorMs < 0 ? '−' : ''}${Math.round(Math.abs(r.errorMs))}`, 'ok');
    } else {
      kb.mark(midi, 'bad', 450);
      vibrate();
      if (r.reason === 'rest') msg.textContent = 'That was a rest.';
      else if (r.reason === 'extra') msg.textContent = 'An extra press.';
      else if (r.reason === 'pitch') msg.textContent = 'Not that key.';
      else if (r.reason === 'early') msg.textContent = 'A bit early.';
      else if (r.reason === 'late') msg.textContent = 'A bit late.';
      msg.className = 'st-msg bad';
      if (r.reason !== 'extra' && r.reason !== 'rest') {
        evStates[r.expectedIndex] = 'miss';
        staff.setState(r.expectedIndex, 'miss');
        if (r.errorMs !== undefined) staff.annotate(r.expectedIndex, `${r.errorMs > 0 ? '+' : r.errorMs < 0 ? '−' : ''}${Math.round(Math.abs(r.errorMs))}`, 'bad');
      }
      staff.flashWrong(Math.min(r.expectedIndex, ex.events.length - 1));
    }
    if (r.done) finishExercise();
  }

  function vibrate() { if (s.vibrate) try { navigator.vibrate?.(35); } catch { /* ignore */ } }

  function describeFailure(n: NoteTiming): string {
    const where = whereIs(ex, n.event);
    const name = noteName(ex.events[n.event].notes[0]);
    if (n.status === 'missed') return `Missed ${name} (${where})`;
    if (n.status === 'wrongPitch') return `${midiName(n.midi!)} instead of ${name} (${where})`;
    if (n.status === 'early') return `${name} ${ms(n.errorMs!)} early (${where})`;
    if (n.status === 'late') return `${name} ${ms(n.errorMs!)} late (${where})`;
    return `${name} held ${n.status === 'heldShort' ? 'too short' : 'too long'} (${where})`;
  }

  function finishExercise() {
    if (!judge || (phase !== 'take' && phase !== 'countin')) return;
    const sum = judge.summary();
    cancelTake();
    staff.setCursor(null);
    phase = 'celebrate';
    root.dataset.phase = 'celebrate';
    const ok = sum.ok;
    // final states and captions from the authoritative summary
    const st: EventState[] = ex.events.map(() => 'todo');
    staff.clearAnnotations();
    for (const n of sum.notes) {
      st[n.event] = n.ok ? 'done' : 'miss';
      for (let k = n.event + 1; k < ex.events.length && ex.events[k].tieFromPrev; k++) st[k] = st[n.event];
      staff.annotate(n.event, n.errorMs === null ? 'miss' : `${n.errorMs > 0 ? '+' : n.errorMs < 0 ? '−' : ''}${Math.round(Math.abs(n.errorMs))}`, n.ok ? 'ok' : 'bad');
      if (n.errorMs !== null) timings.push({ err: n.errorMs, res: n.residualMs ?? n.errorMs, tol: n.toleranceMs });
    }
    setStates(st);
    results.push(ok);
    strip.set(results.length - 1, ok ? 'right' : 'wrong');
    const bad = sum.notes.filter((n) => !n.ok);
    const extra = sum.restPresses ? 'You pressed on a rest.' : sum.extras ? 'There was an extra press.' : '';
    if (ok) {
      msg.textContent = sum.tendency === 'steady' ? 'Nice! Right on the beat.' : sum.tendency === 'dragging' ? 'Nice! A touch behind the beat.' : 'Nice! A touch ahead of the beat.';
    } else {
      msg.textContent = (bad[0] ? describeFailure(bad[0]) : extra) + (bad[0] && extra ? '. ' + extra : '') + '.';
    }
    msg.className = `st-msg ${ok ? 'good' : 'meh'}`;
    msg.dataset.tendency = sum.tendency;
    bad.slice(0, 3).forEach((n) => {
      mistakes.push({ asked: `${noteName(ex.events[n.event].notes[0])} ${whereIs(ex, n.event)}`, answered: n.status === 'missed' ? 'missed' : n.status === 'wrongPitch' ? midiName(n.midi!) : `${n.status} ${ms(n.errorMs ?? 0)}` });
      shown.push(`Exercise ${results.length}: ${describeFailure(n)}`);
    });
    if (!bad.length && extra) { mistakes.push({ asked: 'rhythm', answered: sum.restPresses ? 'pressed on a rest' : 'extra press' }); shown.push(`Exercise ${results.length}: ${extra}`); }
    if (!reduced() && ok) card.classList.add('celebrate');
    startBtn.hidden = true;
    nextBtn.hidden = false;
    nextBtn.textContent = results.length >= total ? 'See results' : 'Next';
    nextBtn.focus({ preventScroll: true });
    if (s.autoPlay) playAfter = window.setTimeout(startPlay, 450);
    if (s.autoAdvance) autoTimer = window.setTimeout(next, s.autoPlay ? 1500 + ex.events.length * 500 : 1500);
  }

  startBtn.onclick = () => {
    if (phase === 'ready') startTake();
    else if (phase === 'countin' || phase === 'take') beginExercise(false);   // Stop: nothing counted
  };

  function next() {
    if (destroyed) return;
    clearTimeout(autoTimer);
    if (!s.checkOn) { beginExercise(true); return; }
    if (phase === 'celebrate' && results.length >= total) { void showResults(); return; }
    if (phase === 'celebrate') beginExercise(true);
  }
  nextBtn.onclick = next;

  sw.onclick = () => {
    s = { ...s, checkOn: !s.checkOn };
    void saveSheetSettings({ checkOn: s.checkOn });
    if (phase === 'results') return;
    if (s.checkOn && phase === 'celebrate') { results.pop(); strip.set(results.length, 'todo'); timings = []; }
    beginExercise(false);
    applySettings();
  };

  gear.onclick = () => void openRhythmOptions({ onChanged: (v) => {
    const countChanged = v.exerciseCount !== s.exerciseCount;
    const tempoChanged = v.rhythmBpm !== s.rhythmBpm;
    s = { ...v, checkOn: s.checkOn };
    if (countChanged && results.length === 0) { total = s.exerciseCount; strip.setTotal(total); strip.set(0, 'current'); }
    if (tempoChanged && (phase === 'countin' || phase === 'take')) beginExercise(false);
    beatMsNow = 60000 / bpm();
    applySettings();
    if (phase === 'ready') beginExercise(false);
  } });

  async function showResults() {
    phase = 'results';
    root.dataset.phase = 'results';
    clearTimeout(autoTimer);
    stopPlay();
    const correct = results.filter(Boolean).length;
    const comparison = await saveResult({ key: level.key, date: new Date().toISOString(), correct, total: results.length, mistakes });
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
    box.append(timingBlock());
    if (shown.length) {
      const list = el('ul', 'st-mistakes');
      for (const t of shown.slice(0, 6)) list.append(el('li', '', t));
      if (shown.length > 6) list.append(el('li', '', `and ${shown.length - 6} more`));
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

  /** Average offset, tendency and a tiny timeline: one dot per played note, left = early, right = late. */
  function timingBlock(): HTMLElement {
    const wrap = el('div', 'st-timing');
    if (!timings.length) { wrap.append(el('div', 'ear-muted', 'No notes were played, so there is no timing to show.')); wrap.dataset.tendency = 'none'; return wrap; }
    const avg = timings.reduce((a, b) => a + b.err, 0) / timings.length;
    const tend = tendencyOf(avg, beatMsNow);
    wrap.dataset.tendency = tend;
    wrap.dataset.avg = String(Math.round(avg));
    wrap.append(el('div', 'st-tend', TENDENCY_TEXT[tend]));
    wrap.append(el('div', 'ear-muted st-avg', `Average: ${avg === 0 ? 'exactly on time' : `${ms(avg)} ${avg > 0 ? 'late' : 'early'}`}.`));
    const NS = 'http://www.w3.org/2000/svg';
    const W = 280, rows = Math.min(40, timings.length), rowH = Math.max(3, Math.min(6, Math.floor(96 / rows))), H = rows * rowH + 14;
    const R = 300;                                  // shown range +-300 ms
    const x = (v: number) => W / 2 + (Math.max(-R, Math.min(R, v)) / R) * (W / 2 - 6);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'st-timeline'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Timeline of early and late notes');
    const tol = timings.reduce((a, b) => a + b.tol, 0) / timings.length;
    const band = document.createElementNS(NS, 'rect');
    for (const [k, v] of Object.entries({ class: 'st-tl-band', x: x(-tol), y: 0, width: x(tol) - x(-tol), height: H - 12 })) band.setAttribute(k, String(v));
    const mid = document.createElementNS(NS, 'line');
    for (const [k, v] of Object.entries({ class: 'st-tl-mid', x1: W / 2, x2: W / 2, y1: 0, y2: H - 12 })) mid.setAttribute(k, String(v));
    svg.append(band, mid);
    timings.slice(-40).forEach((tm, i) => {
      const c = document.createElementNS(NS, 'circle');
      const good = Math.abs(tm.res) <= tm.tol;
      for (const [k, v] of Object.entries({ class: `st-tl-dot ${good ? 'ok' : 'bad'}`, cx: x(tm.err), cy: 3 + i * rowH + rowH / 2, r: Math.min(2.6, rowH / 2 + 0.6), 'data-err': Math.round(tm.err) })) c.setAttribute(k, String(v));
      svg.append(c);
    });
    for (const [t, ax, an] of [['early', 4, 'start'], ['on time', W / 2, 'middle'], ['late', W - 4, 'end']] as const) {
      const tx = document.createElementNS(NS, 'text');
      for (const [k, v] of Object.entries({ class: 'st-tl-label', x: ax, y: H - 2, 'text-anchor': an })) tx.setAttribute(k, String(v));
      tx.textContent = t;
      svg.append(tx);
    }
    wrap.append(svg);
    return wrap;
  }

  function restart() {
    root.querySelector('.st-results')?.remove();
    stage.hidden = false; kbHost.hidden = false; stripHost.hidden = false;
    results = []; mistakes = []; shown = []; timings = [];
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

  return {
    destroy() {
      destroyed = true;
      clearTimeout(autoTimer);
      cancelTake();
      stopPlay();
      window.removeEventListener('pointerup', padUp);
      kb.destroy(); staff.destroy(); strip.destroy();
      root.remove();
    },
  };
}
