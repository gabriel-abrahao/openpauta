/** Per-score action sheet in the library ("⋮"). */
import { deleteScore } from '../library/library';
import type { ScoreRecord } from '../library/db';
import { exportMusicXml, exportOriginal } from '../storage/exportScore';
import { h, toast } from './dom';

const RESULT_TEXT = { shared: 'Shared', downloaded: 'Downloaded', cancelled: '' } as const;

export function openScoreMenu(rec: ScoreRecord, onChanged: () => void): void {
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
    h('div', { class: 'sheet-handle' }),
    h('div', { class: 'sheet-title' }, rec.title),
    h(
      'div',
      { class: 'menu' },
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
