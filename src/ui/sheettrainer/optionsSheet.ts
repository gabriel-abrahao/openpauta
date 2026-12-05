/** Sheet trainer options sheet (same look and pattern as src/ui/ear/optionsSheet.ts). Every change is saved at once. */
import '../ear/options.css';
import { DEFAULT_SHEET_SETTINGS, loadSheetSettings, saveSheetSettings, sanitizeSheetSettings, type SheetSettings } from '../../sheettrainer/settings';
import { h } from '../dom';
import { sheetHandle } from '../sheet';

let openClose: (() => void) | null = null;

export async function openSheetOptions(opts: { onChanged?(s: SheetSettings): void } = {}): Promise<void> {
  openClose?.();
  let s = await loadSheetSettings();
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
  const sheet = h('div', { class: 'sheet eo-sheet', role: 'dialog', 'aria-label': 'Sheet trainer options' }, sheetHandle({ id: 'sheetOptions', onClose: close }), body);
  scrim.addEventListener('click', close);
  openClose = close;

  const change = async (patch: Partial<SheetSettings>) => {
    s = sanitizeSheetSettings({ ...s, ...patch });
    render();
    s = await saveSheetSettings(patch);
    opts.onChanged?.(s);
    render();
  };
  const toggle = (opt: 'showNoteNames' | 'showKeyLabels' | 'autoAdvance' | 'vibrate' | 'autoPlay', label: string, help?: string) => {
    const box = h('input', { type: 'checkbox', class: 'switch', 'data-opt': opt, role: 'switch' });
    box.checked = s[opt];
    box.addEventListener('change', () => change({ [opt]: box.checked } as Partial<SheetSettings>));
    return h('label', { class: 'eo-toggle' }, h('span', { class: 'eo-label' }, label, help ? h('span', { class: 'eo-help' }, help) : null), box);
  };
  const render = () => {
    const y = body.parentElement?.scrollTop ?? 0;
    const N = s.exerciseCount;
    body.replaceChildren(
      h('div', { class: 'eo-title' }, 'Options'),
      h('p', { class: 'eo-sub' }, 'Changes are saved right away. A new count applies from the next round.'),
      h('div', { class: 'eo-row' }, h('div', { class: 'eo-label' }, 'Number of exercises', h('span', { class: 'eo-help' }, 'Per round')),
        h('div', { class: 'eo-stepper' },
          h('button', { class: 'btn eo-step', type: 'button', 'data-opt': 'exerciseCount', 'data-act': 'dec', 'aria-label': 'Less', disabled: N <= 5, onclick: () => change({ exerciseCount: Math.max(5, N - 5) }) }, '−'),
          h('div', { class: 'eo-val', 'data-val-of': 'exerciseCount', 'aria-live': 'polite' }, String(N)),
          h('button', { class: 'btn eo-step', type: 'button', 'data-opt': 'exerciseCount', 'data-act': 'inc', 'aria-label': 'More', disabled: N >= 50, onclick: () => change({ exerciseCount: Math.min(50, N + 5) }) }, '+'))),
      toggle('showNoteNames', 'Note names on the staff', 'Small letters under each note'),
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
