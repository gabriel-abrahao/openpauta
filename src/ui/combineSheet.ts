/**
 * "Combine N pages into one score?" — shown when several images (and maybe PDFs) are added at once.
 * Pages can be reordered (drag handle, works with touch; or ↑/↓ buttons), removed and added.
 */
import { countPdfPages, renderPdfPage } from '../omr/local';
import { isImage, isPdf, makePagesBundle, naturalCompare, type PageRef } from '../omr/pages';
import { h } from './dom';
import { sheetHandle } from './sheet';

export type CombineChoice = { mode: 'combine'; bundle: File } | { mode: 'separate' } | { mode: 'cancel' };

const stripExt = (n: string) => (n.lastIndexOf('.') > 0 ? n.slice(0, n.lastIndexOf('.')) : n);
const prettyTitle = (n: string) => stripExt(n).replace(/[_]+/g, ' ').trim() || 'Score';

/** All pages of the given files: images are one page, PDFs contribute each page. Natural name order. */
async function expand(files: File[]): Promise<PageRef[]> {
  const pages: PageRef[] = [];
  for (const f of [...files].sort(naturalCompare)) {
    if (isPdf(f)) {
      const n = await countPdfPages(f).catch(() => 1);
      for (let i = 1; i <= n; i++) pages.push({ file: f, page: i });
    } else if (isImage(f)) pages.push({ file: f });
  }
  return pages;
}

export function askCombine(files: File[]): Promise<CombineChoice> {
  return new Promise((resolve) => {
    void (async () => {
      let pages = await expand(files);
      const urls: string[] = [];
      const defaultTitle = prettyTitle(files.slice().sort(naturalCompare)[0]?.name ?? 'Score');

      const titleInput = h('input', { class: 'search', type: 'text', 'aria-label': 'Score title' });
      titleInput.value = defaultTitle;
      const list = h('ol', { class: 'page-list', 'aria-label': 'Pages in reading order' });
      const heading = h('div', { class: 'sheet-title' }, '');
      const combineBtn = h('button', { class: 'btn primary' }, 'Combine & read');
      const addInput = h('input', { type: 'file', multiple: true, hidden: true, accept: '.png,.jpg,.jpeg,.webp,.pdf' });
      const scrim = h('div', { class: 'scrim' });

      const finish = (c: CombineChoice) => {
        window.removeEventListener('keydown', onKey);
        scrim.remove();
        sheet.remove();
        urls.forEach((u) => URL.revokeObjectURL(u));
        resolve(c);
      };
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish({ mode: 'cancel' });

      function thumb(p: PageRef): HTMLImageElement {
        const img = h('img', { class: 'page-thumb', alt: '' });
        if (isPdf(p.file)) {
          void renderPdfPage(p.file, p.page ?? 1, 360).then((b) => {
            const u = URL.createObjectURL(b);
            urls.push(u);
            img.src = u;
          });
        } else {
          const u = URL.createObjectURL(p.file);
          urls.push(u);
          img.src = u;
        }
        return img;
      }
      const thumbs = new Map<PageRef, HTMLImageElement>();
      const thumbFor = (p: PageRef) => thumbs.get(p) ?? (thumbs.set(p, thumb(p)), thumbs.get(p)!);

      const move = (from: number, to: number) => {
        if (to < 0 || to >= pages.length || from === to) return;
        const [p] = pages.splice(from, 1);
        pages.splice(to, 0, p);
        draw();
      };

      function draw() {
        heading.textContent = `Combine ${pages.length} page${pages.length === 1 ? '' : 's'} into one score?`;
        combineBtn.toggleAttribute('disabled', pages.length === 0);
        list.replaceChildren(
          ...pages.map((p, i) => {
            const handle = h('span', { class: 'drag-handle', 'aria-hidden': 'true', title: 'Drag to reorder' }, '⋮⋮');
            const li = h(
              'li',
              { class: 'page-row', 'data-i': String(i) },
              handle,
              h('span', { class: 'page-num' }, String(i + 1)),
              thumbFor(p),
              h('span', { class: 'page-name' }, isPdf(p.file) ? `${p.file.name} · page ${p.page}` : p.file.name),
              h('button', { class: 'icon-btn', 'aria-label': `Move page ${i + 1} up`, disabled: i === 0, onclick: () => move(i, i - 1) }, '↑'),
              h('button', { class: 'icon-btn', 'aria-label': `Move page ${i + 1} down`, disabled: i === pages.length - 1, onclick: () => move(i, i + 1) }, '↓'),
              h('button', { class: 'icon-btn danger', 'aria-label': `Remove page ${i + 1}`, onclick: () => { pages.splice(i, 1); draw(); } }, '✕'),
            );
            handle.addEventListener('pointerdown', (e) => startDrag(e, li));
            return li;
          }),
        );
      }

      /** Pointer-event drag (mouse + touch): move the row live, commit the order on release. */
      function startDrag(e: PointerEvent, li: HTMLElement) {
        e.preventDefault();
        const handle = e.currentTarget as HTMLElement;
        handle.setPointerCapture(e.pointerId);
        li.classList.add('dragging');
        const onMove = (ev: PointerEvent) => {
          const rows = [...list.children] as HTMLElement[];
          const target = rows.find((r) => r !== li && ev.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
          if (target) {
            if (target !== li.nextSibling) list.insertBefore(li, target);
          } else if (list.lastElementChild !== li) list.append(li);
        };
        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          li.classList.remove('dragging');
          const order = ([...list.children] as HTMLElement[]).map((r) => Number(r.dataset.i));
          pages = order.map((i) => pages[i]);
          draw();
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      }

      addInput.addEventListener('change', async () => {
        const more = Array.from(addInput.files ?? []);
        addInput.value = '';
        pages = [...pages, ...(await expand(more))];
        draw();
      });

      combineBtn.addEventListener('click', async () => {
        const title = titleInput.value.trim() || defaultTitle;
        combineBtn.textContent = 'Preparing…';
        combineBtn.setAttribute('disabled', '');
        const bundle = await makePagesBundle(pages, title, title !== defaultTitle);
        finish({ mode: 'combine', bundle });
      });

      const sheet = h(
        'div',
        { class: 'sheet combine-sheet', role: 'dialog', 'aria-label': 'Combine pages' },
        sheetHandle({ id: 'combine', onClose: () => finish({ mode: 'cancel' }) }),
        heading,
        h('p', { class: 'faint', style: 'font-size:.85rem;margin:0 0 8px' }, 'Pages are read in this order. Drag ⋮⋮ or use ↑ ↓ to change it.'),
        h('label', { class: 'faint', style: 'font-size:.8rem' }, 'Title (if left as is, a title found on the first page is used)'),
        titleInput,
        list,
        h('div', { class: 'sheet-ctrl wrap', style: 'justify-content:space-between;margin-top:8px' },
          h('button', { class: 'btn', onclick: () => addInput.click() }, '+ Add pages'),
          h('div', { class: 'sheet-ctrl wrap' },
            h('button', { class: 'btn', onclick: () => finish({ mode: 'separate' }) }, 'Import separately'),
            combineBtn,
          ),
        ),
        addInput,
      );
      scrim.addEventListener('click', () => finish({ mode: 'cancel' }));
      window.addEventListener('keydown', onKey);
      draw();
      document.body.append(scrim, sheet);
    })();
  });
}
