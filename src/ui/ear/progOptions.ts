/** Chord progression options: a bottom sheet like the ear trainer's; every change is saved at once ('ear:prog:settings'). */
import './options.css';
import { DEFAULT_PROG_SETTINGS, loadProgSettings, sanitizeProgSettings, saveProgSettings } from '../../ear/progressions/settings';
import type { ProgLevel, ProgSettings } from '../../ear/progressions/types';
import { h } from '../dom';
import { sheetHandle } from '../sheet';
import { tempoLabel } from './optionsSheet';

export interface ProgOptionsOpts { level?: ProgLevel; onChanged?(s: ProgSettings): void }

let openClose: (() => void) | null = null;

export async function openProgOptions(opts: ProgOptionsOpts = {}): Promise<void> {
  openClose?.();
  let s = await loadProgSettings();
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
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Chord progression options' }, sheetHandle({ id: 'progOptions', onClose: close }), body);
  scrim.addEventListener('click', close);
  openClose = close;

  const change = async (patch: Partial<ProgSettings>) => {
    s = sanitizeProgSettings({ ...s, ...patch });
    render();
    s = await saveProgSettings(patch);
    opts.onChanged?.(s);
    render();
  };
  const row = (label: string, help: string | null, ...ctrl: Node[]) =>
    h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), ...ctrl);
  const segmented = <K extends keyof ProgSettings>(opt: K, options: [ProgSettings[K], string][], aria: string) =>
    h('div', { class: 'eo-opts', role: 'group', 'aria-label': aria },
      ...options.map(([v, text]) =>
        h('button', { class: 'btn eo-opt', type: 'button', 'data-opt': opt, 'data-val': String(v), 'aria-pressed': String(s[opt] === v), onclick: () => change({ [opt]: v } as Partial<ProgSettings>) }, text)));
  const stepper = (opt: 'exerciseCount' | 'tempoBpm' | 'length', dec: () => number, inc: () => number, show: string, small: string | undefined, atMin: boolean, atMax: boolean) =>
    h('div', { class: 'eo-stepper' },
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'dec', 'aria-label': 'Less', disabled: atMin, onclick: () => change({ [opt]: dec() } as Partial<ProgSettings>) }, '−'),
      h('div', { class: 'eo-val', 'data-val-of': opt, 'aria-live': 'polite' }, show, small ? h('small', {}, small) : null),
      h('button', { class: 'btn eo-step', type: 'button', 'data-opt': opt, 'data-act': 'inc', 'aria-label': 'More', disabled: atMax, onclick: () => change({ [opt]: inc() } as Partial<ProgSettings>) }, '+'));
  const toggle = (opt: 'playKey' | 'bassNote' | 'autoAdvance' | 'vibrate' | 'hideSheet', label: string, help?: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': opt, role: 'switch' });
    box.checked = s[opt];
    box.addEventListener('change', () => change({ [opt]: box.checked } as Partial<ProgSettings>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), box);
  };

  const render = () => {
    const y = body.parentElement?.scrollTop ?? 0;
    const parts: (Node | null)[] = [
      h('div', { class: 'eo-title' }, 'Options · Progressions'),
      h('p', { class: 'eo-sub' }, 'Changes are saved right away.'),
      row('Number of exercises', 'Per round', stepper('exerciseCount', () => Math.max(5, s.exerciseCount - 5), () => Math.min(50, s.exerciseCount + 5), String(s.exerciseCount), undefined, s.exerciseCount <= 5, s.exerciseCount >= 50)),
      row('Tempo', null, stepper('tempoBpm', () => Math.max(40, s.tempoBpm - 4), () => Math.min(160, s.tempoBpm + 4), `${s.tempoBpm} BPM`, tempoLabel(s.tempoBpm), s.tempoBpm <= 40, s.tempoBpm >= 160)),
      row('Chord length', 'Beats per chord', segmented('chordBeats', [[1, '1 beat'], [2, '2 beats']], 'Chord length')),
      row('Instrument', null, segmented('instrument', [['piano', 'Piano'], ['guitar', 'Guitar']], 'Instrument')),
      row('Chords play as', null, segmented('chordPlay', [['block', 'Block'], ['arpeggio', 'Arpeggio']], 'Chords play as')),
      row('Voice leading', 'Smooth keeps the voices close together', segmented('voiceLeading', [['smooth', 'Smooth'], ['root', 'Root position']], 'Voice leading')),
      toggle('bassNote', 'Bass note', 'An extra low note under each chord (sound only)'),
      row('Register', 'How high the chords sit', segmented('register', [['low', 'Low'], ['middle', 'Middle'], ['high', 'High']], 'Register')),
      h('div', { class: 'eo-group' }, 'Practice'),
      toggle('playKey', 'Play the key first', 'A short cadence before a new key'),
      row('First chord given', 'Auto: on in levels 1 and 2', segmented('firstGiven', [['auto', 'Auto'], ['on', 'Always'], ['off', 'Never']], 'First chord given')),
      row('Progression length', 'Chords per exercise', stepper('length', () => (s.length <= 2 ? 0 : s.length - 1), () => (s.length === 0 ? 2 : Math.min(6, s.length + 1)), s.length ? String(s.length) : 'By level', s.length ? undefined : '3 to 5', s.length === 0, s.length >= 6)),
      row('Minor-key numerals', 'III VI VII, or ♭III ♭VI ♭VII', segmented('minorFlat', [[false, 'III VI VII'], [true, '♭III ♭VI ♭VII']], 'Minor-key numerals')),
      row('Wheel labels', null, segmented('wheelLabels', [['short', 'Short'], ['full', 'Full']], 'Wheel labels')),
      toggle('autoAdvance', 'Auto-advance after a perfect exercise'),
      toggle('vibrate', 'Vibrate on wrong answers'),
      toggle('hideSheet', 'Hide the sheet', 'Pure ear training: no staff'),
      h('button', { class: 'link-btn eo-reset', type: 'button', 'data-act': 'reset', onclick: () => change({ ...DEFAULT_PROG_SETTINGS }) }, 'Reset to defaults'),
    ];
    body.replaceChildren(...parts.filter((n): n is Node => !!n));
    if (body.parentElement) body.parentElement.scrollTop = y;
  };
  render();
  document.body.append(scrim, sheet);
}
