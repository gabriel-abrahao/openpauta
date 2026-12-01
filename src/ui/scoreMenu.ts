/** Per-score action sheet in the library ("⋮"). */
import { deleteScore, removeFromCollection, updateScoreInfo } from '../library/library';
import type { Collection, ScoreRecord } from '../library/db';
import { openCollectionPicker } from './collections';
import { exportMusicXml, exportOriginal } from '../storage/exportScore';
import { h, toast } from './dom';
import { sheetHandle } from './sheet';

const RESULT_TEXT = { shared: 'Shared', downloaded: 'Downloaded', cancelled: '' } as const;

export function openScoreMenu(rec: ScoreRecord, onChanged: () => void, inCollection?: Collection): void {
  const scrim = h('div', { class: 'scrim' });
  const close = () => {
    scrim.remove();
    sheet.remove();
  };
  const run = (fn: () => Promise<keyof typeof RESULT_TEXT>, what: string) => async () => {
    try {
      const r = await fn();
      close();
      if (RESULT_TEXT[r]) toast(`${RESULT_TEXT[r]}: ${what}`);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 6000);
    }
  };
  const isMusicXmlSource = /\.(musicxml|xml|mxl)$/i.test(rec.sourceName);
  let armed = false;
  const del = h('button', { class: 'menu-item danger' }, 'Delete…');
  del.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      del.textContent = 'Tap again to delete';
      del.classList.add('armed');
      return;
    }
    await deleteScore(rec.id);
    close();
    toast(`Deleted "${rec.title}"`);
    onChanged();
  });
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': `Actions for ${rec.title}` },
    sheetHandle({ id: 'scoreMenu', onClose: close }),
    h('div', { class: 'sheet-title' }, rec.title),
    h(
      'div',
      { class: 'menu' },
      h('button', { class: 'menu-item', onclick: () => { close(); openRenameSheet(rec, onChanged); } }, 'Rename / subtitle…'),
      h('button', { class: 'menu-item', 'data-act': 'add-to-collection', onclick: () => { close(); void openCollectionPicker([rec], onChanged); } }, 'Add to collection…'),
      inCollection
        ? h(
            'button',
            {
              class: 'menu-item',
              'data-act': 'remove-from-collection',
              onclick: async () => {
                await removeFromCollection(inCollection.id, [rec.id]);
                close();
                toast(`Removed from "${inCollection.name}"`);
                onChanged();
              },
            },
            'Remove from this collection',
          )
        : null,
      h('button', { class: 'menu-item', onclick: run(() => exportMusicXml(rec), 'MusicXML') }, 'Export MusicXML'),
      isMusicXmlSource
        ? null
        : h(
            'button',
            { class: 'menu-item', onclick: run(() => exportOriginal(rec), rec.sourceName) },
            `Export original file (${rec.sourceName})`,
          ),
      del,
      h('button', { class: 'menu-item', onclick: close }, 'Cancel'),
    ),
  );
  scrim.addEventListener('click', close);
  document.body.append(scrim, sheet);
}

/** Edit the score's title and subtitle (library card, score heading, exports). */
export function openRenameSheet(rec: ScoreRecord, onChanged: () => void): void {
  const scrim = h('div', { class: 'scrim' });
  const close = () => {
    scrim.remove();
    sheet.remove();
  };
  const title = h('input', { type: 'text', class: 'search', 'aria-label': 'Title', placeholder: 'Title', maxlength: '200' });
  title.value = rec.title;
  const subtitle = h('input', { type: 'text', class: 'search', 'aria-label': 'Subtitle', placeholder: 'Subtitle (optional), e.g. arrangement or edition', maxlength: '200' });
  subtitle.value = rec.subtitle ?? '';
  const save = async () => {
    try {
      await updateScoreInfo(rec.id, { title: title.value, subtitle: subtitle.value });
      close();
      toast('Saved');
      onChanged();
    } catch (e) {
      toast((e as Error).message, 5000);
    }
  };
  for (const el of [title, subtitle]) el.addEventListener('keydown', (e) => e.key === 'Enter' && void save());
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Rename score' },
    sheetHandle({ id: 'rename', onClose: close }),
    h('div', { class: 'sheet-title' }, 'Title and subtitle'),
    h('label', { class: 'field-label' }, 'Title'),
    title,
    h('label', { class: 'field-label' }, 'Subtitle'),
    subtitle,
    h(
      'div',
      { class: 'sheet-ctrl', style: 'justify-content:flex-end;margin-top:4px' },
      h('button', { class: 'btn', onclick: close }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => void save() }, 'Save'),
    ),
  );
  scrim.addEventListener('click', close);
  document.body.append(scrim, sheet);
  title.focus();
  title.select();
}
