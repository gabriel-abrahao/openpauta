/** Custom chapter: pick any items of a section. Presets set the selection; Start saves it and hands back the ids. */
import './options.css';
import { saveCustomSelection } from '../../ear/settings';
import type { ItemDef, SectionId } from '../../ear/types';
import { h } from '../dom';
import { sheetHandle } from '../sheet';

export interface CustomChooserOpts {
  section: SectionId;
  items: ItemDef[];
  initial: string[];
  onStart(ids: string[]): void;
}

export const MIN_CUSTOM = 2;

/** Presets by size in semitones (robust to item ids). Chords: by number of notes. */
export function presetsFor(section: SectionId): { id: string; label: string; test: (i: ItemDef) => boolean }[] {
  const top = (i: ItemDef) => i.semitones[i.semitones.length - 1] - i.semitones[0];
  return section === 'intervals'
    ? [
        { id: 'thirds', label: 'Thirds', test: (i) => top(i) === 3 || top(i) === 4 },
        { id: 'fourths-fifths', label: 'Fourths and fifths', test: (i) => top(i) === 5 || top(i) === 7 },
        { id: 'hard', label: 'Hard ones', test: (i) => [6, 10, 11, 13, 14].includes(top(i)) },
      ]
    : [
        { id: 'triads', label: 'Triads', test: (i) => i.semitones.length === 3 },
        { id: 'sevenths', label: 'Sevenths', test: (i) => i.semitones.length === 4 },
      ];
}

export function openCustomChooser(opts: CustomChooserOpts): void {
  const { items } = opts;
  const valid = new Set(items.map((i) => i.id));
  const sel = new Set(opts.initial.filter((id) => valid.has(id)));
  const scrim = h('div', { class: 'scrim eo-scrim' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    scrim.remove();
    sheet.remove();
  };
  const msg = h('p', { class: 'ec-msg', role: 'status', 'aria-live': 'polite' });
  const count = h('div', { class: 'ec-count' });
  const chips = new Map<string, HTMLButtonElement>();
  const sync = () => {
    for (const [id, b] of chips) b.setAttribute('aria-pressed', String(sel.has(id)));
    count.replaceChildren(h('span', { 'data-ec': 'count' }, `${sel.size} of ${items.length} chosen`), h('span', {}, `Pick at least ${MIN_CUSTOM}`));
    if (sel.size >= MIN_CUSTOM) msg.textContent = '';
  };
  const set = (ids: Iterable<string>) => {
    sel.clear();
    for (const id of ids) sel.add(id);
    sync();
  };
  for (const it of items) {
    const b = h(
      'button',
      { class: 'btn ec-chip', type: 'button', 'data-id': it.id, 'aria-pressed': 'false', onclick: () => (sel.has(it.id) ? sel.delete(it.id) : sel.add(it.id), sync()) },
      h('span', { class: 'ec-name' }, it.name),
      h('span', { class: 'ec-short' }, it.short),
    );
    chips.set(it.id, b);
  }
  const preset = (id: string, label: string, ids: () => string[]) =>
    h('button', { class: 'btn', type: 'button', 'data-preset': id, onclick: () => set(ids()) }, label);
  const presets = h(
    'div',
    { class: 'ec-presets' },
    preset('all', 'All', () => items.map((i) => i.id)),
    preset('none', 'None', () => []),
    ...presetsFor(opts.section).map((p) => preset(p.id, p.label, () => items.filter(p.test).map((i) => i.id))),
  );
  const start = h(
    'button',
    {
      class: 'btn primary ec-start',
      type: 'button',
      'data-act': 'start',
      onclick: async () => {
        if (sel.size < MIN_CUSTOM) {
          msg.textContent = `Pick at least ${MIN_CUSTOM} to practise.`;
          return;
        }
        const ids = items.filter((i) => sel.has(i.id)).map((i) => i.id); // order of `items`
        await saveCustomSelection(opts.section, ids).catch(() => {});
        close();
        opts.onStart(ids);
      },
    },
    'Start',
  );
  const sheet = h(
    'div',
    { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Custom chapter' },
    sheetHandle({ id: 'earCustom', onClose: close }),
    h('div', { class: 'eo-title' }, 'Custom chapter'),
    h('p', { class: 'eo-sub' }, opts.section === 'intervals' ? 'Choose the intervals to practise.' : 'Choose the chords to practise.'),
    presets,
    h('div', { class: 'ec-grid' }, ...chips.values()),
    h('div', { class: 'ec-foot' }, count, msg, start),
  );
  scrim.addEventListener('click', close);
  sync();
  document.body.append(scrim, sheet);
}
