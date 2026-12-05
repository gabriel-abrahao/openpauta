/** Sheet trainer, rhythm chapters: the options sheet (rhythm section on top of the shared sheet options) and the Custom rhythm chooser. */
import '../ear/options.css';
import { BPM_RANGE, METER_IDS, sanitizeRhythmCustom } from '../../sheettrainer/rhythmLevels';
import type { MeterId, RhythmCustomConfig } from '../../sheettrainer/model';
import { DEFAULT_SHEET_SETTINGS, loadRhythmCustomConfig, loadSheetSettings, saveRhythmCustomConfig, saveSheetSettings, sanitizeSheetSettings, type SheetSettings } from '../../sheettrainer/settings';
import { h } from '../dom';
import { sheetHandle } from '../sheet';

let openClose: (() => void) | null = null;

type BoolOpt = 'showNoteNames' | 'showKeyLabels' | 'autoAdvance' | 'vibrate' | 'autoPlay' | 'countIn' | 'clickTake' | 'clickPlay' | 'tapOnly' | 'strictDuration' | 'showBeatDots';

export async function openRhythmOptions(opts: { onChanged?(s: SheetSettings): void } = {}): Promise<void> {
  openClose?.();
  let s = await loadSheetSettings();
  const scrim = h('div', { class: 'scrim eo-scrim' });
  const body = h('div', { class: 'eo-body' });
  let closed = false;
  const close = () => { if (closed) return; closed = true; openClose = null; scrim.remove(); sheet.remove(); };
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Rhythm options' }, sheetHandle({ id: 'rhythmOptions', onClose: close }), body);
  scrim.addEventListener('click', close);
  openClose = close;

  const change = async (patch: Partial<SheetSettings>) => {
    s = sanitizeSheetSettings({ ...s, ...patch });
    render();
    s = await saveSheetSettings(patch);
    opts.onChanged?.(s);
    render();
  };
  const toggle = (opt: BoolOpt, label: string, help?: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': opt, role: 'switch' });
    box.checked = s[opt];
    box.addEventListener('change', () => change({ [opt]: box.checked } as Partial<SheetSettings>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), box);
  };
  const stepper = (opt: 'exerciseCount' | 'rhythmBpm', label: string, help: string, lo: number, hi: number, step: number) =>
    h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, label, h('span', { class: 'eo-help' }, help)),
      h('div', { class: 'eo-stepper' },
        h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'dec', 'aria-label': 'Less', disabled: s[opt] <= lo, onclick: () => change({ [opt]: Math.max(lo, s[opt] - step) }) }, '−'),
        h('div', { class: 'eo-val', 'data-val-of': opt, 'aria-live': 'polite' }, String(s[opt])),
        h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'inc', 'aria-label': 'More', disabled: s[opt] >= hi, onclick: () => change({ [opt]: Math.min(hi, s[opt] + step) }) }, '+')));
  const render = () => {
    const y = body.parentElement?.scrollTop ?? 0;
    body.replaceChildren(
      h('div', { class: 'eo-title' }, 'Rhythm options'),
      h('p', { class: 'eo-sub' }, 'Changes are saved right away. A new count applies from the next round.'),
      stepper('rhythmBpm', 'Tempo', 'Beats per minute (the Custom chapter has its own)', BPM_RANGE[0], BPM_RANGE[1], 4),
      toggle('countIn', 'Count-in', 'One bar of clicks before you start'),
      toggle('clickTake', 'Metronome click while you play'),
      toggle('showBeatDots', 'Beat dots', 'Dots that light up with each beat'),
      toggle('tapOnly', 'Tap only', 'Any key counts for pitch; only the timing is judged'),
      toggle('strictDuration', 'Strict note length', 'Also judge how long you hold each note'),
      toggle('clickPlay', 'Metronome during play', 'Clicks while the sheet is played back'),
      stepper('exerciseCount', 'Number of exercises', 'Per round', 5, 50, 5),
      toggle('showKeyLabels', 'Labels on the keys', 'A letter on every white key'),
      toggle('autoPlay', 'Play the sheet after each answer', 'Hear how it should sound, right or wrong'),
      toggle('autoAdvance', 'Auto-advance after a finished phrase'),
      toggle('vibrate', 'Vibrate on wrong keys'),
      h('button', { class: 'link-btn eo-reset', type: 'button', 'data-act': 'reset', onclick: () => change({ ...DEFAULT_SHEET_SETTINGS, checkOn: s.checkOn }) }, 'Reset to defaults'),
    );
    if (body.parentElement) body.parentElement.scrollTop = y;
  };
  render();
  document.body.append(scrim, sheet);
}

export async function openRhythmCustom(onStart: (cfg: RhythmCustomConfig) => void): Promise<void> {
  let c = await loadRhythmCustomConfig();
  const scrim = h('div', { class: 'scrim eo-scrim' });
  const body = h('div', { class: 'eo-body' });
  const close = () => { scrim.remove(); sheet.remove(); };
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Custom rhythm chapter' }, sheetHandle({ id: 'rhythmCustom', onClose: close }), body);
  scrim.addEventListener('click', close);
  const set = (p: Partial<RhythmCustomConfig>) => { c = sanitizeRhythmCustom({ ...c, ...p }); void saveRhythmCustomConfig(c); render(); };
  const row = (label: string, ...n: Node[]) => h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, label), ...n);
  const toggle = (k: 'triplets' | 'dotted' | 'ties' | 'rests', label: string, help: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': k, role: 'switch' });
    box.checked = c[k];
    box.addEventListener('change', () => set({ [k]: box.checked } as Partial<RhythmCustomConfig>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, h('span', { class: 'eo-help' }, help)), box);
  };
  const VALUES: [string, string][] = [['w', 'Whole'], ['h', 'Half'], ['e', 'Eighth'], ['s', 'Sixteenth']];
  const valueBtn = ([v, t]: [string, string]) => {
    const on = c.values.includes(v);
    return h('button', { class: 'btn eo-opt', type: 'button', 'data-opt': 'values', 'data-val': v, 'aria-pressed': String(on), onclick: () => set({ values: on ? c.values.replace(v, '') : c.values + v }) }, t);
  };
  const stepper = (k: 'bars' | 'bpm', lo: number, hi: number, step: number) =>
    h('div', { class: 'eo-stepper' },
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': k, 'data-act': 'dec', 'aria-label': 'Less', disabled: c[k] <= lo, onclick: () => set({ [k]: Math.max(lo, c[k] - step) }) }, '−'),
      h('div', { class: 'eo-val', 'data-val-of': k }, String(c[k])),
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': k, 'data-act': 'inc', 'aria-label': 'More', disabled: c[k] >= hi, onclick: () => set({ [k]: Math.min(hi, c[k] + step) }) }, '+'));
  const render = () => {
    body.replaceChildren(
      h('div', { class: 'eo-title' }, 'Custom rhythm'),
      h('p', { class: 'eo-sub' }, 'Quarter notes are always in. Your choice is remembered.'),
      row('Note values', h('div', { class: 'eo-opts', role: 'group', 'aria-label': 'Note values' }, ...VALUES.map(valueBtn))),
      toggle('dotted', 'Dotted notes', 'A dotted quarter before an eighth, dotted halves'),
      toggle('triplets', 'Triplets', 'Three eighths in the time of two (not in 6/8)'),
      toggle('ties', 'Ties', 'Some notes held across the next'),
      toggle('rests', 'Rests', 'Silent beats: do not press'),
      row('Meter', h('div', { class: 'eo-opts', role: 'group', 'aria-label': 'Meter' }, ...METER_IDS.map((m: MeterId) =>
        h('button', { class: 'btn eo-opt', type: 'button', 'data-opt': 'meter', 'data-val': m, 'aria-pressed': String(c.meter === m), onclick: () => set({ meter: m }) }, m)))),
      row('Bars per exercise', stepper('bars', 1, 4, 1)),
      row('Tempo (BPM)', stepper('bpm', BPM_RANGE[0], BPM_RANGE[1], 4)),
      h('div', { class: 'ec-foot' }, h('button', { class: 'btn primary ec-start', type: 'button', 'data-act': 'start', onclick: () => { close(); onStart(c); } }, 'Start')),
    );
  };
  render();
  document.body.append(scrim, sheet);
}
