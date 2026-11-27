import { acceptedExtensions } from '../importers';
import { addFiles, deleteScore, listScores, matches, type AddOutcome } from '../library/library';
import type { ScoreRecord } from '../library/db';
import { h, toast } from './dom';
import { getSettings, saveSettings } from '../settings';
import { checkOmrServer } from '../importers/omr';

const SAMPLE_URL = new URL('samples/ode-to-joy.musicxml', document.baseURI).href;

function summarize(results: AddOutcome[]): string {
  const added = results.filter((r) => r.ok).length;
  const dup = results.filter((r) => !r.ok && r.duplicate).length;
  const failed = results.filter((r) => !r.ok && !r.duplicate);
  const parts: string[] = [];
  if (added) parts.push(`Added ${added}`);
  if (dup) parts.push(`${dup} already in library`);
  if (failed.length) parts.push(`${failed.length} failed: ${failed.map((f) => (f.ok ? '' : f.error)).join('; ')}`);
  return parts.join(' · ') || 'Nothing added';
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function renderLibrary(root: HTMLElement): () => void {
  let query = '';
  let scores: ScoreRecord[] = [];
  let armedDelete: string | null = null;

  const fileInput = h('input', {
    type: 'file',
    multiple: true,
    accept: acceptedExtensions.join(','),
    hidden: true,
  });
  const listEl = h('ul', { class: 'score-list' });
  const search = h('input', {
    type: 'search',
    class: 'search',
    placeholder: 'Search title, composer, instrument…',
    'aria-label': 'Search library',
  });
  const dropHint = h('div', { class: 'drop-overlay' }, 'Drop MusicXML files to add them');

  async function handleFiles(files: FileList | File[]) {
    if (!files.length) return;
    const needsOcr = Array.from(files).some((f) => /\.(pdf|png|jpe?g|webp)$/i.test(f.name));
    toast(needsOcr ? 'Recognizing sheet music… (about 15 s per page)' : 'Adding…', 120000);
    const res = await addFiles(Array.from(files));
    toast(summarize(res), 5000);
    await refresh();
  }

  async function addSample() {
    try {
      const resp = await fetch(SAMPLE_URL);
      const blob = await resp.blob();
      await handleFiles([new File([blob], 'ode-to-joy.musicxml', { type: 'application/vnd.recordare.musicxml+xml' })]);
    } catch (e) {
      toast(`Could not load sample: ${(e as Error).message}`);
    }
  }

  function card(s: ScoreRecord): HTMLElement {
    const armed = armedDelete === s.id;
    const del = h(
      'button',
      {
        class: armed ? 'icon-btn danger armed' : 'icon-btn danger',
        'aria-label': armed ? `Confirm delete ${s.title}` : `Delete ${s.title}`,
        title: armed ? 'Tap again to delete' : 'Delete',
        onclick: async (ev: Event) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (armedDelete === s.id) {
            await deleteScore(s.id);
            armedDelete = null;
            toast(`Deleted "${s.title}"`);
            await refresh();
          } else {
            armedDelete = s.id;
            draw();
          }
        },
      },
      armed ? 'Delete?' : '✕',
    );
    return h(
      'li',
      {},
      h(
        'a',
        { class: 'score-card', href: `#/score/${encodeURIComponent(s.id)}` },
        h(
          'div',
          { class: 'score-main' },
          h('div', { class: 'score-title' }, s.title),
          s.composer ? h('div', { class: 'score-composer' }, s.composer) : null,
          h(
            'div',
            { class: 'score-meta' },
            `${s.tracks.length} track${s.tracks.length === 1 ? '' : 's'}: ${s.tracks.join(', ')}`,
          ),
          h(
            'div',
            { class: 'score-meta faint' },
            `${s.sourceName} · added ${formatDate(s.addedAt)}`,
            s.status === 'needs-review' ? h('span', { class: 'badge' }, 'needs review') : null,
          ),
          s.warnings?.length ? h('div', { class: 'score-meta warn' }, s.warnings.join(' · ')) : null,
        ),
        del,
      ),
    );
  }

  function draw() {
    const visible = scores.filter((s) => matches(s, query));
    listEl.replaceChildren();
    if (!scores.length) {
      listEl.append(
        h(
          'li',
          { class: 'empty' },
          h('p', {}, 'Your library is empty.'),
          h('p', { class: 'faint' }, `Add ${acceptedExtensions.join(', ')} files, or try the sample.`),
          h('button', { class: 'btn', onclick: addSample }, 'Add sample score'),
        ),
      );
    } else if (!visible.length) {
      listEl.append(h('li', { class: 'empty faint' }, `No scores match "${query}".`));
    } else {
      for (const s of visible) listEl.append(card(s));
    }
  }

  async function refresh() {
    scores = await listScores();
    draw();
  }

  fileInput.addEventListener('change', () => {
    if (fileInput.files) void handleFiles(fileInput.files);
    fileInput.value = '';
  });
  search.addEventListener('input', () => {
    query = search.value;
    draw();
  });

  // Desktop drag & drop anywhere on the page
  let dragDepth = 0;
  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    dragDepth++;
    root.classList.add('dragging');
  };
  const onDragLeave = () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) root.classList.remove('dragging');
  };
  const onDragOver = (e: DragEvent) => e.preventDefault();
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth = 0;
    root.classList.remove('dragging');
    if (e.dataTransfer?.files.length) void handleFiles(e.dataTransfer.files);
  };
  window.addEventListener('dragenter', onDragEnter);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('drop', onDrop);

  // Clicking elsewhere disarms a pending delete
  const disarm = () => {
    if (armedDelete) {
      armedDelete = null;
      draw();
    }
  };
  document.addEventListener('click', disarm);

  // Settings sheet (OCR server)
  const urlInput = h('input', {
    type: 'url',
    class: 'search',
    placeholder: 'http://localhost:8765',
    'aria-label': 'OCR server URL',
  });
  urlInput.value = getSettings().omrServerUrl ?? '';
  const testResult = h('div', { class: 'hint faint', style: 'text-align:left' }, '');
  const scrim = h('div', { class: 'scrim', hidden: true });
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Settings', hidden: true },
    h('div', { class: 'sheet-handle' }),
    h('div', { class: 'sheet-title' }, 'OCR server (for PDF / image import)'),
    h(
      'p',
      { class: 'faint', style: 'font-size:.85rem;margin:0 0 10px' },
      'Run omr-server/server.py on your computer and enter its address. Leave empty to import MusicXML only.',
    ),
    urlInput,
    h(
      'div',
      { class: 'sheet-ctrl', style: 'justify-content:flex-end' },
      h(
        'button',
        {
          class: 'btn',
          onclick: async () => {
            testResult.textContent = 'Testing…';
            try {
              testResult.textContent = `Connected (${await checkOmrServer(urlInput.value.trim())})`;
            } catch (e) {
              testResult.textContent = `Not reachable: ${(e as Error).message}`;
            }
          },
        },
        'Test',
      ),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: () => {
            saveSettings({ ...getSettings(), omrServerUrl: urlInput.value.trim() || undefined });
            openSettings(false);
            toast('Settings saved');
          },
        },
        'Save',
      ),
    ),
    testResult,
  );
  const openSettings = (open: boolean) => {
    sheet.hidden = !open;
    scrim.hidden = !open;
  };
  scrim.addEventListener('click', () => openSettings(false));

  root.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      h('h1', {}, 'Library'),
      h('button', { class: 'icon-btn light', 'aria-label': 'Settings', onclick: () => openSettings(true) }, '⚙'),
      h('button', { class: 'btn primary', onclick: () => fileInput.click() }, '+ Add files'),
    ),
    h('main', { class: 'library' }, search, listEl),
    fileInput,
    dropHint,
    scrim,
    sheet,
  );
  void refresh();

  return () => {
    window.removeEventListener('dragenter', onDragEnter);
    window.removeEventListener('dragleave', onDragLeave);
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('drop', onDrop);
    document.removeEventListener('click', disarm);
    root.classList.remove('dragging');
  };
}
