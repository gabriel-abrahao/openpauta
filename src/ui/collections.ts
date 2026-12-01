/** Sheets for collections (setlists): add to collection, name prompt, confirm, collection menu, reorder, zip import. */
import type { Collection, ScoreRecord } from '../library/db';
import {
  addToCollection,
  createCollection,
  deleteCollection,
  listCollections,
  moveInCollection,
  removeFromCollection,
  renameCollection,
} from '../library/library';
import { h, toast } from './dom';
import { sheetHandle } from './sheet';
import type { ZipContents } from '../storage/collectionZip';

/** Opens a bottom sheet; `build` gets `close` and returns the content below the handle. */
function showSheet(label: string, id: string, build: (close: () => void) => (Node | null)[], onClosed?: () => void): () => void {
  const scrim = h('div', { class: 'scrim coll-scrim' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    scrim.remove();
    sheet.remove();
    onClosed?.();
  };
  const sheet = h('div', { class: 'sheet coll-sheet', role: 'dialog', 'aria-label': label }, sheetHandle({ id, onClose: close }), ...build(close));
  scrim.addEventListener('click', close);
  document.body.append(scrim, sheet);
  return close;
}

export function confirmSheet(opts: { title: string; text?: string; confirm: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    showSheet(
      opts.title,
      'collConfirm',
      (close) => [
        h('div', { class: 'sheet-title' }, opts.title),
        opts.text ? h('p', { class: 'faint coll-text' }, opts.text) : null,
        h(
          'div',
          { class: 'sheet-ctrl coll-actions' },
          h('button', { class: 'btn', onclick: close }, 'Cancel'),
          h(
            'button',
            {
              class: opts.danger ? 'btn danger-fill' : 'btn primary',
              'data-act': 'confirm',
              onclick: () => {
                answer = true;
                close();
              },
            },
            opts.confirm,
          ),
        ),
      ],
      () => resolve(answer),
    );
  });
}

export function askName(opts: { title: string; initial?: string; confirm?: string; placeholder?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    showSheet(
      opts.title,
      'collName',
      (close) => {
        const input = h('input', { type: 'text', class: 'search', 'aria-label': 'Collection name', placeholder: opts.placeholder ?? 'Name', maxlength: '80' });
        input.value = opts.initial ?? '';
        const ok = () => {
          if (!input.value.trim()) return toast('Please enter a name');
          answer = input.value.trim();
          close();
        };
        input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
        setTimeout(() => (input.focus(), input.select()), 50);
        return [
          h('div', { class: 'sheet-title' }, opts.title),
          input,
          h(
            'div',
            { class: 'sheet-ctrl coll-actions' },
            h('button', { class: 'btn', onclick: close }, 'Cancel'),
            h('button', { class: 'btn primary', 'data-act': 'confirm', onclick: ok }, opts.confirm ?? 'Save'),
          ),
        ];
      },
      () => resolve(answer),
    );
  });
}

/** "Add to collection…": a checkbox per collection (applied right away) plus "New collection…". */
export async function openCollectionPicker(songs: ScoreRecord[], onChanged: () => void): Promise<void> {
  const ids = songs.map((s) => s.id);
  const render = (close: () => void, list: Collection[], host: HTMLElement) => {
    host.replaceChildren();
    if (!list.length) host.append(h('p', { class: 'faint coll-text' }, 'No collections yet. Create one to group songs, e.g. a setlist.'));
    for (const c of list) {
      const inCount = ids.filter((i) => c.songIds.includes(i)).length;
      const box = h('input', { type: 'checkbox', class: 'switch', 'aria-label': c.name });
      box.checked = inCount === ids.length;
      box.indeterminate = inCount > 0 && inCount < ids.length;
      box.addEventListener('change', async () => {
        if (box.checked) {
          const n = await addToCollection(c.id, ids);
          toast(n ? `Added to "${c.name}"` : `Already in "${c.name}"`);
        } else {
          await removeFromCollection(c.id, ids);
          toast(`Removed from "${c.name}"`);
        }
        onChanged();
        render(close, await listCollections(), host);
      });
      host.append(
        h('label', { class: 'coll-row', 'data-coll': c.name }, h('span', { class: 'coll-row-name' }, c.name, h('span', { class: 'faint' }, ` · ${c.songIds.length}`)), box),
      );
    }
  };
  const list = await listCollections();
  showSheet(
    'Add to collection',
    'collPicker',
    (close) => {
      const host = h('div', { class: 'coll-rows' });
      render(close, list, host);
      return [
        h('div', { class: 'sheet-title' }, ids.length === 1 ? `Add "${songs[0].title}" to…` : `Add ${ids.length} songs to…`),
        host,
        h(
          'button',
          {
            class: 'menu-item',
            'data-act': 'new-collection',
            onclick: async () => {
              close();
              const name = await askName({ title: 'New collection', placeholder: 'e.g. Spring concert', confirm: 'Create' });
              if (!name) return;
              await createCollection(name, ids);
              toast(`Created "${name}"`);
              onChanged();
            },
          },
          'New collection…',
        ),
        h('div', { class: 'sheet-ctrl coll-actions' }, h('button', { class: 'btn primary', onclick: close }, 'Done')),
      ];
    },
  );
}

export interface CollectionMenuActions {
  onChanged: () => void;
  exportZip: (c: Collection) => void;
}

export function openCollectionMenu(c: Collection, a: CollectionMenuActions, songsOf: () => Promise<ScoreRecord[]>): void {
  showSheet(`Collection ${c.name}`, 'collMenu', (close) => [
    h('div', { class: 'sheet-title' }, c.name),
    h(
      'div',
      { class: 'menu' },
      h(
        'button',
        {
          class: 'menu-item',
          onclick: async () => {
            close();
            const name = await askName({ title: 'Rename collection', initial: c.name });
            if (!name) return;
            await renameCollection(c.id, name);
            a.onChanged();
          },
        },
        'Rename…',
      ),
      h('button', { class: 'menu-item', onclick: async () => { close(); openReorderSheet(c.id, await songsOf(), a.onChanged); } }, 'Reorder songs…'),
      h('button', { class: 'menu-item', onclick: () => { close(); a.exportZip(c); } }, 'Export as zip…'),
      h(
        'button',
        {
          class: 'menu-item danger',
          onclick: async () => {
            close();
            const ok = await confirmSheet({
              title: `Delete collection "${c.name}"?`,
              text: 'The songs stay in your library; only the collection is removed.',
              confirm: 'Delete collection',
              danger: true,
            });
            if (!ok) return;
            await deleteCollection(c.id);
            toast(`Deleted collection "${c.name}"`);
            a.onChanged();
          },
        },
        'Delete collection…',
      ),
      h('button', { class: 'menu-item', onclick: close }, 'Cancel'),
    ),
  ]);
}

/** Simple up/down reordering; every tap is saved right away. */
export function openReorderSheet(collectionId: string, initial: ScoreRecord[], onChanged: () => void): void {
  let songs = initial;
  showSheet(
    'Reorder songs',
    'collReorder',
    (close) => {
      const list = h('ol', { class: 'reorder-list' });
      const draw = () => {
        list.replaceChildren();
        songs.forEach((s, i) => {
          const move = async (d: -1 | 1) => {
            await moveInCollection(collectionId, s.id, d);
            const next = [...songs];
            [next[i], next[i + d]] = [next[i + d], next[i]];
            songs = next;
            draw();
            onChanged();
          };
          list.append(
            h(
              'li',
              { class: 'reorder-row', 'data-title': s.title },
              h('span', { class: 'reorder-n' }, String(i + 1)),
              h('span', { class: 'reorder-title' }, s.title),
              h('button', { class: 'icon-btn', 'aria-label': `Move ${s.title} up`, 'data-dir': 'up', disabled: i === 0, onclick: () => void move(-1) }, '▲'),
              h('button', { class: 'icon-btn', 'aria-label': `Move ${s.title} down`, 'data-dir': 'down', disabled: i === songs.length - 1, onclick: () => void move(1) }, '▼'),
            ),
          );
        });
        if (!songs.length) list.append(h('li', { class: 'faint coll-text' }, 'No songs in this collection.'));
      };
      draw();
      return [
        h('div', { class: 'sheet-title' }, 'Reorder songs'),
        list,
        h('div', { class: 'sheet-ctrl coll-actions' }, h('button', { class: 'btn primary', onclick: close }, 'Done')),
      ];
    },
  );
}

export interface ZipImportChoice {
  /** null = just import the songs. */
  target: { mode: 'new'; name: string } | { mode: 'existing'; id: string } | null;
}

/** "Import N songs from x.zip" sheet. Resolves null when cancelled. */
export function openZipImportSheet(zipName: string, zip: ZipContents, existing: Collection[]): Promise<ZipImportChoice | null> {
  return new Promise((resolve) => {
    let answer: ZipImportChoice | null = null;
    const n = zip.songs.length;
    showSheet(
      'Import zip',
      'zipImport',
      (close) => {
        const asColl = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Add them to a new collection' });
        asColl.checked = zip.hasManifest || n > 1;
        const name = h('input', { type: 'text', class: 'search', 'aria-label': 'Collection name', maxlength: '80' });
        name.value = zip.name;
        const modeNew = h('button', { class: 'seg', 'data-mode': 'new' }, 'Create new');
        const modeOld = h('button', { class: 'seg on', 'data-mode': 'existing' }, 'Add to existing');
        let mode: 'new' | 'existing' = 'existing';
        const clash = h('div', { class: 'coll-clash', hidden: true }, h('p', { class: 'faint coll-text' }, 'A collection with this name exists.'), h('div', { class: 'segmented' }, modeOld, modeNew));
        const find = () => existing.find((c) => c.name.trim().toLowerCase() === name.value.trim().toLowerCase());
        const sync = () => {
          name.hidden = !asColl.checked;
          clash.hidden = !asColl.checked || !find();
        };
        const setMode = (m: 'new' | 'existing') => {
          mode = m;
          modeNew.classList.toggle('on', m === 'new');
          modeOld.classList.toggle('on', m === 'existing');
        };
        modeNew.addEventListener('click', () => setMode('new'));
        modeOld.addEventListener('click', () => setMode('existing'));
        asColl.addEventListener('change', sync);
        name.addEventListener('input', sync);
        sync();
        const go = () => {
          const nm = name.value.trim();
          if (asColl.checked && !nm) return toast('Please enter a collection name');
          const clashing = find();
          answer = { target: !asColl.checked ? null : clashing && mode === 'existing' ? { mode: 'existing', id: clashing.id } : { mode: 'new', name: nm } };
          close();
        };
        return [
          h('div', { class: 'sheet-title' }, `Import ${n} song${n === 1 ? '' : 's'} from ${zipName}`),
          zip.otherScores ? h('p', { class: 'faint coll-text' }, `${zip.otherScores} PDF/image file${zip.otherScores === 1 ? '' : 's'} in the zip will be skipped (open them separately).`) : null,
          h('label', { class: 'coll-row' }, h('span', { class: 'coll-row-name' }, 'Add them to a new collection'), asColl),
          name,
          clash,
          h(
            'div',
            { class: 'sheet-ctrl coll-actions' },
            h('button', { class: 'btn', onclick: close }, 'Cancel'),
            h('button', { class: 'btn primary', 'data-act': 'import', onclick: go }, 'Import'),
          ),
        ];
      },
      () => resolve(answer),
    );
  });
}
