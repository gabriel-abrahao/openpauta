/** Sheet trainer: the Custom chapter chooser (clef, range, accidentals, notes per exercise, chords). */
import '../ear/options.css';
import { RANGE_LABEL, sanitizeCustom } from '../../sheettrainer/levels';
import type { CustomConfig, CustomRange } from '../../sheettrainer/model';
import { loadCustomConfig, saveCustomConfig } from '../../sheettrainer/settings';
import { h } from '../dom';
import { sheetHandle } from '../sheet';

export async function openSheetCustom(onStart: (cfg: CustomConfig) => void): Promise<void> {
  let c = await loadCustomConfig();
  const scrim = h('div', { class: 'scrim eo-scrim' });
  const body = h('div', { class: 'eo-body' });
  const close = () => { scrim.remove(); sheet.remove(); };
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Custom sheet chapter' }, sheetHandle({ id: 'sheetCustom', onClose: close }), body);
  scrim.addEventListener('click', close);
  const set = (p: Partial<CustomConfig>) => { c = sanitizeCustom({ ...c, ...p }); void saveCustomConfig(c); render(); };
  const seg = <K extends keyof CustomConfig>(k: K, opts: [CustomConfig[K], string][], aria: string) =>
    h('div', { class: 'eo-opts', role: 'group', 'aria-label': aria }, ...opts.map(([v, t]) =>
      h('button', { class: 'btn eo-opt', type: 'button', 'data-opt': k, 'data-val': String(v), 'aria-pressed': String(c[k] === v), onclick: () => set({ [k]: v } as Partial<CustomConfig>) }, t)));
  const row = (label: string, ...n: Node[]) => h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, label), ...n);
  const toggle = (k: 'accidentals' | 'chords', label: string, help: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': k, role: 'switch' });
    box.checked = c[k];
    box.addEventListener('change', () => set({ [k]: box.checked } as Partial<CustomConfig>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, h('span', { class: 'eo-help' }, help)), box);
  };
  const render = () => {
    body.replaceChildren(
      h('div', { class: 'eo-title' }, 'Custom chapter'),
      h('p', { class: 'eo-sub' }, 'Build your own mix. Your choice is remembered.'),
      row('Clef', seg('clef', [['treble', 'Treble'], ['bass', 'Bass'], ['both', 'Both']], 'Clef')),
      row('Range', seg('range', (Object.keys(RANGE_LABEL) as CustomRange[]).map((k) => [k, RANGE_LABEL[k]] as [CustomRange, string]), 'Range')),
      toggle('accidentals', 'Sharps and flats', 'Some notes on the black keys'),
      toggle('chords', 'Chords', 'Some events are 2 or 3 notes together'),
      row('Notes per exercise',
        h('div', { class: 'eo-stepper' },
          h('button', { class: 'btn eo-step', type: 'button', 'data-opt': 'notes', 'data-act': 'dec', 'aria-label': 'Fewer', disabled: c.notes <= 1, onclick: () => set({ notes: c.notes - 1 }) }, '−'),
          h('div', { class: 'eo-val', 'data-val-of': 'notes' }, String(c.notes)),
          h('button', { class: 'btn eo-step', type: 'button', 'data-opt': 'notes', 'data-act': 'inc', 'aria-label': 'More', disabled: c.notes >= 6, onclick: () => set({ notes: c.notes + 1 }) }, '+'))),
      h('div', { class: 'ec-foot' }, h('button', { class: 'btn primary ec-start', type: 'button', 'data-act': 'start', onclick: () => { close(); onStart(c); } }, 'Start')),
    );
  };
  render();
  document.body.append(scrim, sheet);
}
