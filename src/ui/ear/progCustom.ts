/** Custom progression chapter: choose the chords, the key mode and the progression length. Start saves and hands over. */
import './options.css';
import { MAX_LEN, MIN_LEN, idsForMode, sanitizeCustomConfig, type ProgCustomConfig } from '../../ear/progressions/levels';
import { getProgSettings } from '../../ear/progressions/settings';
import { NUMERALS, getNumeral, numeralName, numeralParts, labelStyle, numeralHtml } from '../../ear/progressions/theory';
import type { ModeChoice, NumeralGroup } from '../../ear/progressions/types';
import { h } from '../dom';
import { sheetHandle } from '../sheet';
import { saveProgCustom } from '../../ear/progressions/settings';

export const MIN_CUSTOM = 2;
export const MAX_CUSTOM = 14;   // a wheel holds up to 14 wedges

const GROUPS: { id: NumeralGroup; title: string }[] = [
  { id: 'triads', title: 'Major-key triads' },
  { id: 'minor', title: 'Minor-key triads and borrowed chords' },
  { id: 'borrowed', title: 'Colour chords' },
  { id: 'sevenths', title: 'Seventh chords' },
  { id: 'inversions', title: 'Inversions' },
  { id: 'secondary', title: 'Secondary dominants' },
];

export function openProgCustom(opts: { initial: ProgCustomConfig; onStart(cfg: ProgCustomConfig): void }): void {
  let cfg = sanitizeCustomConfig(opts.initial);
  const sel = new Set(cfg.ids);
  const scrim = h('div', { class: 'scrim eo-scrim' });
  let closed = false;
  const close = () => { if (closed) return; closed = true; scrim.remove(); sheet.remove(); };
  const msg = h('p', { class: 'ec-msg', role: 'status', 'aria-live': 'polite' });
  const count = h('div', { class: 'ec-count' });
  const modeRow = h('div', { class: 'eo-opts', role: 'group', 'aria-label': 'Key' });
  const lenVal = h('div', { class: 'eo-val', 'data-val-of': 'length' });
  const decBtn = h('button', { class: 'btn eo-step', type: 'button', 'data-act': 'dec', 'aria-label': 'Fewer chords' }, '−');
  const incBtn = h('button', { class: 'btn eo-step', type: 'button', 'data-act': 'inc', 'aria-label': 'More chords' }, '+');
  const grid = h('div', { class: 'pc-groups' });
  const presetsEl = h('div', { class: 'ec-presets pc-presets' });

  const classical = () => labelStyle(cfg.mode === 'both' ? ['major', 'minor'] : [cfg.mode], getProgSettings().minorFlat).classical;
  const valid = () => new Set(idsForMode(cfg.mode));

  function renderModes() {
    modeRow.replaceChildren(...(['major', 'minor', 'both'] as ModeChoice[]).map((m) =>
      h('button', { class: 'btn eo-opt', type: 'button', 'data-mode': m, 'aria-pressed': String(cfg.mode === m), onclick: () => { cfg = { ...cfg, mode: m }; for (const id of [...sel]) if (!valid().has(id)) sel.delete(id); sync(); } },
        m === 'major' ? 'Major' : m === 'minor' ? 'Minor' : 'Both')));
  }
  function renderGrid() {
    const ok = valid();
    const cls = classical();
    grid.replaceChildren();
    for (const g of GROUPS) {
      const defs = NUMERALS.filter((d) => d.group === g.id && ok.has(d.id));
      if (!defs.length) continue;
      grid.append(h('div', { class: 'eo-group' }, g.title));
      const wrap = h('div', { class: 'ec-grid' });
      for (const d of defs) {
        const chip = h('button', { class: 'btn ec-chip pc-chip', type: 'button', 'data-id': d.id, 'aria-pressed': String(sel.has(d.id)), onclick: () => toggleId(d.id) },
          h('span', { class: 'ec-name' }), h('span', { class: 'ec-short' }, numeralName(d, cfg.mode === 'minor' ? ['minor'] : ['major'])));
        (chip.firstElementChild as HTMLElement).innerHTML = numeralHtml(numeralParts(d, cls));
        wrap.append(chip);
      }
      grid.append(wrap);
    }
  }
  function toggleId(id: string) {
    if (sel.has(id)) sel.delete(id);
    else if (sel.size >= MAX_CUSTOM) { msg.textContent = `At most ${MAX_CUSTOM} chords fit on the wheel.`; return; }
    else sel.add(id);
    syncChips();
  }
  function syncChips() {
    for (const b of grid.querySelectorAll<HTMLButtonElement>('.pc-chip')) b.setAttribute('aria-pressed', String(sel.has(b.dataset.id!)));
    count.replaceChildren(h('span', { 'data-ec': 'count' }, `${sel.size} chosen`), h('span', {}, `Pick ${MIN_CUSTOM} to ${MAX_CUSTOM}`));
    if (sel.size >= MIN_CUSTOM && sel.size <= MAX_CUSTOM) msg.textContent = '';
  }
  function renderPresets() {
    const ok = () => valid();
    const set = (ids: string[]) => { sel.clear(); for (const id of ids.slice(0, MAX_CUSTOM)) sel.add(id); syncChips(); };
    const grp = (g: NumeralGroup) => NUMERALS.filter((d) => d.group === g && ok().has(d.id)).map((d) => d.id);
    const mk = (id: string, label: string, ids: () => string[]) => h('button', { class: 'btn', type: 'button', 'data-preset': id, onclick: () => set(ids()) }, label);
    presetsEl.replaceChildren(
      mk('triads', 'Basic triads', () => (cfg.mode === 'minor' ? ['i', 'iv', 'V', 'bVI', 'bVII', 'bIII'] : cfg.mode === 'both' ? ['I', 'IV', 'V', 'vi', 'i', 'iv', 'bVI', 'bVII'] : ['I', 'ii', 'IV', 'V', 'vi'])),
      mk('sevenths', 'Sevenths', () => grp('sevenths').slice(0, 8)),
      mk('inversions', 'Inversions', () => grp('inversions').slice(0, 10)),
      mk('secondary', 'Secondary', () => grp('secondary').slice(0, 10)),
      mk('none', 'None', () => []),
    );
  }
  function syncLen() {
    lenVal.textContent = String(cfg.length);
    decBtn.disabled = cfg.length <= MIN_LEN;
    incBtn.disabled = cfg.length >= MAX_LEN;
  }
  function sync() { renderModes(); renderGrid(); renderPresets(); syncChips(); syncLen(); }
  decBtn.onclick = () => { cfg = { ...cfg, length: Math.max(MIN_LEN, cfg.length - 1) }; syncLen(); };
  incBtn.onclick = () => { cfg = { ...cfg, length: Math.min(MAX_LEN, cfg.length + 1) }; syncLen(); };

  const start = h('button', { class: 'btn primary ec-start', type: 'button', 'data-act': 'start', onclick: async () => {
    if (sel.size < MIN_CUSTOM) { msg.textContent = `Pick at least ${MIN_CUSTOM} chords to practise.`; return; }
    const ids = NUMERALS.filter((d) => sel.has(d.id) && getNumeral(d.id)).map((d) => d.id);
    const out: ProgCustomConfig = sanitizeCustomConfig({ ids, mode: cfg.mode, length: cfg.length });
    await saveProgCustom(out).catch(() => {});
    close();
    opts.onStart(out);
  } }, 'Start');
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Custom chapter' },
    sheetHandle({ id: 'progCustom', onClose: close }),
    h('div', { class: 'eo-title' }, 'Custom chapter'),
    h('p', { class: 'eo-sub' }, 'Choose the key, the length and the chords to practise.'),
    h('div', { class: 'eo-row pc-compact' }, h('div', { class: 'eo-label' }, 'Key'), modeRow),
    h('div', { class: 'eo-row inline pc-compact' }, h('div', { class: 'eo-label' }, 'Chords per progression'), h('div', { class: 'eo-stepper pc-len' }, decBtn, lenVal, incBtn)),
    presetsEl,
    grid,
    h('div', { class: 'ec-foot' }, count, msg, start),
  );
  scrim.addEventListener('click', close);
  sync();
  document.body.append(scrim, sheet);
}

