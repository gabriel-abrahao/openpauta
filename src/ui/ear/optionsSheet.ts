/** Ear trainer options: a bottom sheet with big controls; every change is saved at once. */
import './options.css';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from '../../ear/settings';
import type { EarSettings, SectionId } from '../../ear/types';
import { h } from '../dom';
import { sheetHandle } from '../sheet';

export interface EarOptionsOpts {
  /** 'all' (training home): both the interval and the chord settings are shown. */
  section: SectionId | 'all';
  onChanged?(s: EarSettings): void;
}

export const tempoLabel = (bpm: number) => (bpm < 56 ? 'slow' : bpm <= 92 ? 'medium' : 'fast');

let openClose: (() => void) | null = null;

export async function openEarOptions(opts: EarOptionsOpts): Promise<void> {
  openClose?.();
  let s = await loadSettings();
  const scrim = h('div', { class: 'scrim eo-scrim' });
  const body = h('div', { class: 'eo-body' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openClose = null;
    scrim.remove();
    sheet.remove();
  };
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Ear trainer options' }, sheetHandle({ id: 'earOptions', onClose: close }), body);
  scrim.addEventListener('click', close);
  openClose = close;

  const change = async (patch: Partial<EarSettings>) => {
    s = sanitizeSettings({ ...s, ...patch }); // show it at once; the stored (validated) value follows
    render();
    s = await saveSettings(patch);
    opts.onChanged?.(s);
    render();
  };

  const row = (label: string, help: string | null, ...ctrl: Node[]) =>
    h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), ...ctrl);

  const segmented = <K extends keyof EarSettings>(opt: K, options: [EarSettings[K], string][], aria: string) =>
    h(
      'div',
      { class: 'eo-opts', role: 'group', 'aria-label': aria },
      ...options.map(([v, text]) =>
        h('button', { class: 'btn eo-opt', type: 'button', 'data-opt': opt, 'data-val': String(v), 'aria-pressed': String(s[opt] === v), onclick: () => change({ [opt]: v } as Partial<EarSettings>) }, text),
      ),
    );

  const stepper = <K extends 'exerciseCount' | 'tempoBpm'>(opt: K, step: number, min: number, max: number, show: string, small?: string) =>
    h(
      'div',
      { class: 'eo-stepper' },
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'dec', 'aria-label': 'Less', disabled: s[opt] <= min, onclick: () => change({ [opt]: Math.max(min, s[opt] - step) } as Partial<EarSettings>) }, '−'),
      h('div', { class: 'eo-val', 'data-val-of': opt, 'aria-live': 'polite' }, show, small ? h('small', {}, small) : null),
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'inc', 'aria-label': 'More', disabled: s[opt] >= max, onclick: () => change({ [opt]: Math.min(max, s[opt] + step) } as Partial<EarSettings>) }, '+'),
    );

  const toggle = (opt: 'inversions' | 'autoAdvance' | 'vibrate' | 'hideSheet', label: string, help?: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': opt, role: 'switch' });
    box.checked = s[opt];
    box.addEventListener('change', () => change({ [opt]: box.checked } as Partial<EarSettings>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), box);
  };

  const render = () => {
    const y = body.parentElement?.scrollTop ?? 0;
    const sameKnown = [0.1, 0.33, 0.6].some((v) => Math.abs(s.sameKeyChance - v) < 0.005);
    const parts: (Node | null)[] = [
      h('div', { class: 'eo-title' }, 'Options'),
      h('p', { class: 'eo-sub' }, 'Changes are saved right away.'),
      row('Number of exercises', 'Per round', stepper('exerciseCount', 5, 5, 50, String(s.exerciseCount))),
      row('Tempo', null, stepper('tempoBpm', 4, 40, 160, `${s.tempoBpm} BPM`, tempoLabel(s.tempoBpm))),
      row('Instrument', null, segmented('instrument', [['piano', 'Piano'], ['guitar', 'Guitar']], 'Instrument')),
      row('Register', 'How high the notes sit', segmented('register', [['low', 'Low'], ['middle', 'Middle'], ['high', 'High']], 'Register')),
      h('div', { class: 'eo-group' }, opts.section === 'intervals' ? 'Intervals' : opts.section === 'chords' ? 'Chords' : 'Intervals and chords'),
      opts.section !== 'chords' ? row('Intervals play as', null, segmented('intervalPlay', [['ascending', 'Ascending'], ['descending', 'Descending'], ['together', 'Together'], ['mixed', 'Mixed']], 'Intervals play as')) : null,
      opts.section !== 'intervals' ? row('Chords play as', null, segmented('chordPlay', [['block', 'Block'], ['arpeggio', 'Arpeggio'], ['both', 'Both']], 'Chords play as')) : null,
      opts.section !== 'intervals' ? toggle('inversions', 'Random inversions', 'The answer is still the chord type') : null,
      h('div', { class: 'eo-group' }, 'Practice'),
      row(
        'Same key again',
        sameKnown ? 'How often a question stays in the previous key' : `Custom: ${Math.round(s.sameKeyChance * 100)} %`,
        segmented('sameKeyChance', [[0.1, 'Rarely 10 %'], [0.33, 'Default 33 %'], [0.6, 'Often 60 %']], 'Same key chance'),
      ),
      row('Wheel labels', null, segmented('wheelLabels', [['short', 'Short'], ['full', 'Full']], 'Wheel labels')),
      toggle('autoAdvance', 'Auto-advance after a correct answer'),
      toggle('vibrate', 'Vibrate on wrong answers'),
      toggle('hideSheet', 'Hide the sheet', 'Pure ear training: no staff'),
      h('button', { class: 'link-btn eo-reset', type: 'button', 'data-act': 'reset', onclick: () => change({ ...DEFAULT_SETTINGS }) }, 'Reset to defaults'),
    ];
    body.replaceChildren(...parts.filter((n): n is Node => !!n));
    if (body.parentElement) body.parentElement.scrollTop = y;
  };
  render();
  document.body.append(scrim, sheet);
}
