/** "Split track" sheet (from the 🎚 track mixer): one track per staff / voice / chord position. */
import { getScore, splitTrack, undoEdits } from '../library/library';
import { analyzeParts, splitOptions, type SplitOption } from '../score/splitVoices';
import { musicXmlText } from '../storage/exportScore';
import { h, toast } from './dom';
import { sheetHandle } from './sheet';

/** Re-open the current score view with the new data. */
function reloadScore() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export async function openSplitSheet(scoreId: string, trackIndex: number, trackName: string): Promise<void> {
  const rec = await getScore(scoreId);
  if (!rec) return;
  let options: SplitOption[] = [];
  try {
    const part = analyzeParts(musicXmlText(rec))[trackIndex];
    if (part) options = splitOptions(part);
  } catch (e) {
    toast(`Can't split this score: ${(e as Error).message}`, 5000);
    return;
  }

  const scrim = h('div', { class: 'scrim split-scrim' });
  const close = () => {
    scrim.remove();
    sheet.remove();
  };
  const run = async (o: SplitOption) => {
    try {
      const { names } = await splitTrack(scoreId, trackIndex, o.mode, o.staff);
      close();
      toast(`Split "${trackName}" into ${names.join(', ')}`, 5000);
      reloadScore();
    } catch (e) {
      toast(`Split failed: ${(e as Error).message}`, 6000);
    }
  };
  const list = options.length
    ? h(
        'div',
        { class: 'split-options' },
        ...options.map((o) =>
          h(
            'div',
            { class: 'split-option' },
            h('button', { class: 'btn', onclick: () => void run(o) }, o.label),
            o.warning ? h('div', { class: 'faint split-warn' }, `⚠ ${o.warning}`) : null,
          ),
        ),
      )
    : h('p', { class: 'faint' }, 'This track has one staff with a single voice and no chords: nothing to split.');
  const sheet = h(
    'div',
    { class: 'sheet split-sheet', role: 'dialog', 'aria-label': `Split ${trackName}` },
    sheetHandle({ id: 'split', onClose: close }),
    h('div', { class: 'sheet-title' }, `Split "${trackName}"`),
    h(
      'p',
      { class: 'faint', style: 'font-size:.85rem;margin:0 0 10px' },
      'Gives each voice its own track (e.g. for choir practice). You can undo it later from the track list.',
    ),
    list,
    h('div', { class: 'sheet-ctrl', style: 'justify-content:flex-end;margin-top:10px' }, h('button', { class: 'btn', onclick: close }, 'Cancel')),
  );
  scrim.addEventListener('click', close);
  document.body.append(scrim, sheet);
}

export async function undoSplit(scoreId: string): Promise<void> {
  await undoEdits(scoreId);
  toast('Back to the original tracks');
  reloadScore();
}
