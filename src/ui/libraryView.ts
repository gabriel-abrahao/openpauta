import { acceptedExtensions } from '../importers';
import { addFiles, createCollection, deleteScores, listCollections, listScores, matches, type AddOutcome } from '../library/library';
import type { Collection, ScoreRecord } from '../library/db';
import { askName, confirmSheet, openCollectionMenu, openCollectionPicker, openZipImportSheet } from './collections';
import { buildCollectionZip, isCollectionZip, readCollectionZip } from '../storage/collectionZip';
import { importZipSongs } from '../library/collectionImport';
import { shareOrDownload } from '../storage/exportScore';
import { h, toast } from './dom';
import { clearSharedMarker, sharedMarker, takeSharedFiles } from '../share/receive';
import { getSettings, saveSettings } from '../settings';
import { checkOmrServer } from '../importers/omr';
import {
  cancelLocalOcr,
  canRunLocalOcr,
  deleteLocalOcr,
  getLocalOcrStatus,
  hasMeasuredSpeed,
  prepareLocalOcr,
  secondsPerPage,
} from '../omr/local';
import { fmtDuration, fmtMB, OcrPanel } from './ocrPanel';
import { runSpeedTest } from './speedTest';
import { pianoButton } from './piano';
import { trainingButton } from './earButton';
import { voiceColor } from './voiceColors';
import { openScoreMenu } from './scoreMenu';
import { discardInterruptedJob, getInterruptedJob } from '../omr/background';
import { askCombine } from './combineSheet';
import { isImage, isPagesBundle, isPdf } from '../omr/pages';
import { BACKUP_EXT, download, exportLibrary, importLibrary, isBackupFile } from '../storage/backup';
import {
  chooseFolder,
  folderState,
  folderSupported,
  forgetFolder,
  onFolderChange,
  reconnectFolder,
  scheduleFolderSync,
  syncFolder,
} from '../storage/folder';
import { canInstall, isInstalled, onInstallChange, promptInstall, requestPersistentStorage, storageInfo } from '../storage/persistence';
import { sheetHandle } from './sheet';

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
  let collections: Collection[] = [];
  const LAST_KEY = 'smp.collection';
  let activeId: string | null = (() => {
    try {
      return localStorage.getItem(LAST_KEY) || null;
    } catch {
      return null;
    }
  })();
  let selecting = false;
  const selected = new Set<string>();
  const setActive = (id: string | null) => {
    activeId = id;
    try {
      if (id) localStorage.setItem(LAST_KEY, id);
      else localStorage.removeItem(LAST_KEY);
    } catch {
      /* ignore */
    }
  };

  const fileInput = h('input', {
    type: 'file',
    multiple: true,
    accept: [...acceptedExtensions, BACKUP_EXT, '.zip'].join(','),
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

  /** Imports files; returns the ids of newly added scores. */
  async function handleFiles(files: FileList | File[]): Promise<string[]> {
    if (!files.length) return [];
    const added: string[] = [];
    const all = Array.from(files);
    // Library backups are restored, everything else is imported as a score.
    for (const b of all.filter(isBackupFile)) {
      try {
        const r = await importLibrary(b);
        toast(`Restored ${r.added} score${r.added === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} already here)` : ''}`, 5000);
        scheduleFolderSync();
      } catch (e) {
        toast(`Could not restore "${b.name}": ${(e as Error).message}`, 6000);
      }
    }
    // Zips: a collection (setlist) or a bundle of MusicXML files. (.mxl/.mscz are zips too, but not named .zip.)
    for (const z of all.filter((f) => !isBackupFile(f) && isCollectionZip(f))) {
      try {
        added.push(...(await importZip(z)));
      } catch (e) {
        toast(`Could not read "${z.name}": ${(e as Error).message}`, 6000);
      }
    }
    let scores = all.filter((f) => !isBackupFile(f) && !isCollectionZip(f));
    // Several images (maybe with PDFs) at once: offer to read them as pages of one score.
    const pageFiles = scores.filter((f) => isImage(f) || isPdf(f));
    if (pageFiles.length >= 2 && pageFiles.some(isImage)) {
      const choice = await askCombine(pageFiles);
      if (choice.mode !== 'separate') scores = scores.filter((f) => !pageFiles.includes(f));
      if (choice.mode === 'combine') scores.push(choice.bundle);
    }
    if (scores.length) {
      const needsOcr = scores.some((f) => isImage(f) || isPdf(f) || isPagesBundle(f));
      if (!needsOcr) toast('Adding…'); // OCR shows its own progress panel
      // MuseScore files report their own steps (first import downloads the reader).
      const hasMscz = scores.some((f) => /\.msc[zx]$/i.test(f.name));
      const res = await addFiles(scores, hasMscz ? (t) => toast(t, 120000) : undefined);
      toast(summarize(res), 5000);
      for (const r of res) if (r.ok) added.push(r.record.id);
    }
    await refresh();
    return added;
  }

  /** Reads a zip, asks what to do, imports sequentially. Returns ids of newly added songs. */
  async function importZip(file: File): Promise<string[]> {
    toast(`Reading ${file.name}…`, 120000);
    const zip = await readCollectionZip(file);
    document.getElementById('toast')?.classList.remove('show');
    if (!zip.songs.length) {
      toast(zip.otherScores ? `"${file.name}" holds PDFs/images only; open those files directly to read them` : `No MusicXML files found in "${file.name}"`, 6000);
      return [];
    }
    const choice = await openZipImportSheet(file.name, zip, collections);
    if (!choice) {
      toast('Import cancelled');
      return [];
    }
    const r = await importZipSongs(zip, choice.target, (t) => toast(t, 120000));
    const parts = [`Added ${r.added}`];
    if (r.already) parts.push(`${r.already} already in your library`);
    if (r.collection) parts.push(`collection "${r.collection}"`);
    if (zip.otherScores) parts.push(`${zip.otherScores} PDF/image skipped`);
    if (r.failed.length) parts.push(`${r.failed.length} failed: ${r.failed.join('; ')}`);
    toast(parts.join(' · '), 7000);
    if (r.collection) {
      const c = (await listCollections()).find((x) => x.name === r.collection);
      if (c) setActive(c.id);
    }
    await refresh();
    return [];
  }

  /** Files shared from Android's share sheet (stored by the service worker). */
  async function handleShared() {
    const marker = sharedMarker();
    if (marker) clearSharedMarker();
    if (marker === 'none') return toast('Only files (scores, PDFs, images) can be shared to this app', 5000);
    if (marker === 'error') return toast('Could not read the shared file', 5000);
    const files = await takeSharedFiles(); // removed from storage right away: no re-import loops
    if (!files.length) {
      if (marker) toast('The shared file was not received. Please try sharing again.', 5000);
      return;
    }
    try {
      const added = await handleFiles(files);
      if (added.length === 1) location.hash = `#/score/${encodeURIComponent(added[0])}`;
    } catch (e) {
      toast(`Could not import the shared file: ${(e as Error).message}`, 6000);
    }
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

  /** One outlined chip per track, with its voice colour; "· me" on the voice chosen in My Voice. */
  function trackChips(s: ScoreRecord): HTMLElement {
    const names = s.tracks.map((t, i) => s.prefs?.trackNames?.[i]?.trim() || t);
    const me = s.prefs?.myVoice;
    return h(
      'div',
      { class: 'score-tracks', 'aria-label': `${names.length} track${names.length === 1 ? '' : 's'}: ${names.join(', ')}`, 'data-tracks': names.join(', ') },
      ...names.map((n, i) =>
        h(
          'span',
          { class: i === me ? 'track-chip me' : 'track-chip', style: `--voice:${voiceColor(i)}`, 'data-name': n },
          h('span', { class: 'voice-dot', 'aria-hidden': 'true' }),
          i === me ? `${n} · me` : n,
        ),
      ),
    );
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
            await deleteScores([s.id]);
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
    const check = h('input', { type: 'checkbox', class: 'score-check', 'aria-label': `Select ${s.title}` });
    check.checked = selected.has(s.id);
    const active = collections.find((c) => c.id === activeId);
    const link = h(
        'a',
        { class: selecting ? 'score-card selecting' : 'score-card', href: `#/score/${encodeURIComponent(s.id)}`, 'data-id': s.id },
        selecting ? check : null,
        h(
          'div',
          { class: 'score-main' },
          h('div', { class: 'score-title' }, s.title),
          s.subtitle ? h('div', { class: 'score-subtitle' }, s.subtitle) : null,
          s.composer ? h('div', { class: 'score-composer' }, s.composer) : null,
          trackChips(s),
          h(
            'div',
            { class: 'score-meta faint' },
            `${s.sourceName} · added ${formatDate(s.addedAt)}`,
            s.status === 'needs-review' ? h('span', { class: 'badge' }, 'needs review') : null,
          ),
          s.warnings?.length ? h('div', { class: 'score-meta warn' }, s.warnings.join(' · ')) : null,
        ),
        h(
          'button',
          {
            class: 'icon-btn menu-btn',
            'aria-label': `More actions for ${s.title}`,
            title: 'Export, delete…',
            onclick: (ev: Event) => {
              ev.preventDefault();
              ev.stopPropagation();
              openScoreMenu(s, () => void refresh(), active);
            },
          },
          '⋮',
        ),
        del,
      );
    // Selection mode: tapping toggles instead of opening; a long press starts it.
    link.addEventListener('click', (ev) => {
      if (suppressClick) {
        ev.preventDefault();
        suppressClick = false;
      } else if (selecting) {
        ev.preventDefault();
        toggleSelected(s.id);
      }
    });
    let pressTimer: number | undefined;
    let startX = 0;
    let startY = 0;
    const cancelPress = () => clearTimeout(pressTimer);
    link.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      startX = ev.clientX;
      startY = ev.clientY;
      cancelPress();
      pressTimer = window.setTimeout(() => {
        suppressClick = true;
        setTimeout(() => (suppressClick = false), 700);
        if (!selecting) startSelecting();
        toggleSelected(s.id, true);
      }, 550);
    });
    link.addEventListener('pointermove', (ev) => Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8 && cancelPress());
    for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) link.addEventListener(t, cancelPress);
    link.addEventListener('contextmenu', (ev) => {
      if (suppressClick || selecting) ev.preventDefault();
    });
    return h('li', {}, link);
  }

  let suppressClick = false;
  function startSelecting() {
    selecting = true;
    selected.clear();
    draw();
  }
  function stopSelecting() {
    selecting = false;
    selected.clear();
    draw();
  }
  function toggleSelected(id: string, on?: boolean) {
    if (on ?? !selected.has(id)) selected.add(id);
    else selected.delete(id);
    draw();
  }

  const activeCollection = () => collections.find((c) => c.id === activeId) ?? null;
  /** Songs in display order: the library order, or the collection's own order. */
  function baseList(): ScoreRecord[] {
    const c = activeCollection();
    if (!c) return scores;
    const byId = new Map(scores.map((s) => [s.id, s]));
    return c.songIds.map((i) => byId.get(i)).filter((s): s is ScoreRecord => !!s);
  }

  async function exportZip(name: string, songs: ScoreRecord[]) {
    try {
      const z = buildCollectionZip(name, songs);
      if (!z.exported) return toast('Nothing could be exported', 5000);
      const r = await shareOrDownload(z.file);
      const note = z.skipped.length ? ` · skipped ${z.skipped.length}: ${z.skipped.map((s) => s.title).join(', ')}` : '';
      if (r !== 'cancelled') toast(`${r === 'shared' ? 'Shared' : 'Downloaded'} ${z.file.name} (${z.exported} song${z.exported === 1 ? '' : 's'})${note}`, 6000);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 6000);
    }
  }

  const chipRow = h('div', { class: 'coll-chips', role: 'toolbar', 'aria-label': 'Collections' });
  function drawChips() {
    chipRow.replaceChildren();
    const mk = (label: string, id: string | null, extra = '') => {
      const on = id === activeId;
      const b = h('button', { class: `coll-chip${on ? ' on' : ''}${extra}`, 'data-coll': id ?? 'all', 'aria-pressed': on ? 'true' : 'false' }, label);
      b.addEventListener('click', () => {
        if (chipPressed) return (chipPressed = false);
        setActive(id);
        draw();
      });
      return b;
    };
    chipRow.append(mk('All', null));
    for (const c of collections) {
      const b = mk(`${c.name} (${c.songIds.length})`, c.id);
      let t: number | undefined;
      b.addEventListener('pointerdown', () => {
        t = window.setTimeout(() => {
          chipPressed = true;
          setTimeout(() => (chipPressed = false), 700);
          openMenu(c);
        }, 550);
      });
      for (const e of ['pointerup', 'pointercancel', 'pointerleave', 'pointermove'] as const) b.addEventListener(e, () => clearTimeout(t));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      chipRow.append(b);
      if (c.id === activeId)
        chipRow.append(h('button', { class: 'coll-more', 'aria-label': `Collection actions for ${c.name}`, 'data-act': 'collection-menu', onclick: () => openMenu(c) }, '⋮'));
    }
    chipRow.append(
      h(
        'button',
        {
          class: 'coll-chip add',
          'aria-label': 'New collection',
          'data-act': 'new-collection',
          onclick: async () => {
            const name = await askName({ title: 'New collection', placeholder: 'e.g. Spring concert', confirm: 'Create' });
            if (!name) return;
            const c = await createCollection(name);
            setActive(c.id);
            await refresh();
          },
        },
        '+',
      ),
    );
    chipRow.querySelector('.coll-chip.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  let chipPressed = false;
  function openMenu(c: Collection) {
    openCollectionMenu(
      c,
      {
        onChanged: () => void refresh(),
        exportZip: (cc) => void exportZip(cc.name, baseListOf(cc)),
      },
      async () => baseListOf(c),
    );
  }
  function baseListOf(c: Collection): ScoreRecord[] {
    const byId = new Map(scores.map((s) => [s.id, s]));
    return c.songIds.map((i) => byId.get(i)).filter((s): s is ScoreRecord => !!s);
  }

  const selBar = h('div', { class: 'sel-bar', hidden: true, role: 'toolbar', 'aria-label': 'Selection actions' });
  const selectBtn = h('button', { class: 'btn select-btn', 'data-act': 'select', onclick: () => (selecting ? stopSelecting() : startSelecting()) }, 'Select');
  function drawSelBar() {
    selBar.hidden = !selecting;
    selectBtn.textContent = selecting ? 'Done' : 'Select';
    if (!selecting) return;
    /** In the order the songs were tapped. */
    const chosen = () => [...selected].map((id) => scores.find((s) => s.id === id)).filter((s): s is ScoreRecord => !!s);
    const n = selected.size;
    const need = (fn: () => void) => () => (selected.size ? fn() : toast('Select at least one song'));
    const del = h(
      'button',
      {
        class: 'btn danger sel-delete',
        'data-act': 'sel-delete',
        onclick: need(async () => {
          const ok = await confirmSheet({
            title: `Delete ${n} song${n === 1 ? '' : 's'}?`,
            text: 'They are removed from the library and from all collections. This cannot be undone.',
            confirm: 'Delete',
            danger: true,
          });
          if (!ok) return;
          await deleteScores([...selected]);
          toast(`Deleted ${n} song${n === 1 ? '' : 's'}`);
          selected.clear();
          await refresh();
        }),
      },
      'Delete',
    );
    selBar.replaceChildren(
      h('div', { class: 'sel-head' }, h('div', { class: 'sel-count' }, n ? `${n} selected` : 'Tap songs to select'), del),
      h(
        'div',
        { class: 'sel-actions' },
        h('button', { class: 'btn', 'data-act': 'sel-add', onclick: need(() => void openCollectionPicker(chosen(), () => void refresh())) }, 'Add to collection…'),
        h('button', { class: 'btn', 'data-act': 'sel-export', onclick: need(() => void exportZip('Selection', chosen())) }, 'Export as zip…'),
      ),
    );
  }

  function draw() {
    const base = baseList();
    const visible = base.filter((s) => matches(s, query));
    listEl.replaceChildren();
    drawChips();
    drawSelBar();
    root.classList.toggle('selecting', selecting);
    document.body.classList.toggle('lib-selecting', selecting);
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
    } else if (activeCollection() && !base.length) {
      listEl.append(h('li', { class: 'empty faint' }, 'This collection is empty. Use ⋮ on a song, then "Add to collection…", or tap Select.'));
    } else if (!visible.length) {
      listEl.append(h('li', { class: 'empty faint' }, `No scores match "${query}".`));
    } else {
      for (const s of visible) listEl.append(card(s));
    }
  }

  async function refresh() {
    [scores, collections] = await Promise.all([listScores(), listCollections()]);
    if (activeId && !collections.some((c) => c.id === activeId)) setActive(null);
    for (const id of [...selected]) if (!scores.some((s) => s.id === id)) selected.delete(id);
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
  const lyricsToggle = h('input', { type: 'checkbox', class: 'switch', style: 'flex:none', 'aria-label': 'Read lyrics' });
  lyricsToggle.checked = getSettings().ocrLyrics !== false;
  lyricsToggle.addEventListener('change', () => {
    saveSettings({ ...getSettings(), ocrLyrics: lyricsToggle.checked });
    toast(lyricsToggle.checked ? 'OCR will read lyrics' : 'OCR will skip lyrics');
  });
  const localStatus = h('div', { class: 'ocr-status' }, '');
  const localActions = h('div', { class: 'sheet-ctrl', style: 'justify-content:flex-end;margin-top:6px' });

  async function refreshLocalStatus() {
    if (!canRunLocalOcr()) return;
    const st = await getLocalOcrStatus();
    localActions.replaceChildren();
    if (!st.available) {
      localStatus.textContent = 'Not available on this site.';
      return;
    }
    const speed = `Recognition: ${fmtDuration(secondsPerPage())} per page${hasMeasuredSpeed() ? ' on this device' : ' (estimate)'}.`;
    if (st.missingBytes === 0) {
      localStatus.textContent = `✓ Downloaded (${fmtMB(st.totalBytes)}), works offline. ${speed}`;
      localActions.append(
        h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              await deleteLocalOcr();
              toast(`Removed OCR engine, freed ${fmtMB(st.totalBytes)}`);
              void refreshLocalStatus();
            },
          },
          `Remove (${fmtMB(st.totalBytes)})`,
        ),
      );
    } else {
      localStatus.textContent =
        st.missingBytes < st.totalBytes
          ? `Partly downloaded: ${fmtMB(st.missingBytes)} of ${fmtMB(st.totalBytes)} still needed. ${speed}`
          : `Not downloaded yet (${fmtMB(st.totalBytes)}, one-time). ${speed}`;
      localActions.append(
        h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              openSettings(false);
              const panel = new OcrPanel('Downloading OCR engine', {
                downloadBytes: st.missingBytes,
                pages: 0,
                secPerPage: 0,
                onCancel: cancelLocalOcr,
              });
              try {
                await prepareLocalOcr((p) => panel.update(p));
                toast('OCR engine ready, also offline');
              } catch (e) {
                toast(`OCR engine: ${(e as Error).message}`);
              } finally {
                panel.close();
                void refreshLocalStatus();
              }
            },
          },
          `Download now (${fmtMB(st.missingBytes)})`,
        ),
      );
    }
  }
  const scrim = h('div', { class: 'scrim', hidden: true });
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-label': 'Settings', hidden: true },
    sheetHandle({ id: 'settings', onClose: () => openSettings(false) }),
    h('div', { class: 'sheet-title' }, 'Reading sheet music (OCR)'),
    h(
      'label',
      { class: 'sheet-ctrl', style: 'justify-content:space-between;margin-bottom:14px' },
      h(
        'span',
        {},
        'Read lyrics',
        h('span', { class: 'faint', style: 'display:block;font-size:.8rem' }, 'Text under the staves becomes lyrics (check them after OCR). Pages without text are not slowed down.'),
      ),
      lyricsToggle,
    ),
    h('div', { class: 'sheet-title' }, 'OCR server (optional)'),
    h(
      'p',
      { class: 'faint', style: 'font-size:.85rem;margin:0 0 10px' },
      'Faster: run the desktop app or omr-server on a computer and enter its address. Leave empty to use on-device OCR.',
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
    h('div', { class: 'sheet-title', style: 'margin-top:16px' }, 'On-device OCR'),
    h(
      'p',
      { class: 'faint', style: 'font-size:.85rem;margin:0 0 6px' },
      canRunLocalOcr()
        ? 'Without a server, PDFs and photos are recognized on this device. Nothing is downloaded until you use it or press Download.'
        : 'Not supported in this browser (needs Chrome or Edge 137+). Use an OCR server instead.',
    ),
    localStatus,
    localActions,
    canRunLocalOcr()
      ? h(
          'div',
          { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:6px' },
          h('span', { class: 'faint', style: 'font-size:.85rem;margin-right:auto' }, 'Speed test:'),
          h('button', { class: 'btn', onclick: () => { openSettings(false); void runSpeedTest('small'); } }, 'Small (4 bars)'),
          h('button', { class: 'btn', onclick: () => { openSettings(false); void runSpeedTest('page'); } }, 'Real page'),
        )
      : null,
  );
  // ---------- Storage ----------
  const storageStatus = h('div', { class: 'ocr-status' }, '');
  const storageActions = h('div', { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:6px' });
  const folderStatus = h('div', { class: 'ocr-status' }, '');
  const folderActions = h('div', { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:6px' });
  const backupInput = h('input', { type: 'file', accept: BACKUP_EXT, hidden: true });
  backupInput.addEventListener('change', () => {
    if (backupInput.files?.length) void handleFiles(backupInput.files);
    backupInput.value = '';
  });
  const btn = (label: string, onclick: () => unknown, primary = false) =>
    h('button', { class: primary ? 'btn primary' : 'btn', onclick: () => void onclick() }, label);

  async function refreshStorage() {
    const info = await storageInfo();
    const used = info.usage ? `Using ${fmtMB(info.usage)}${info.quota ? ` of ${fmtMB(info.quota)} available` : ''}.` : '';
    storageStatus.textContent =
      info.persisted === true
        ? `✓ Library and OCR engine are kept permanently in this browser (closing the site or restarting is fine). ${used}`
        : info.persisted === false
          ? `Kept in this browser across restarts, but the browser may clear it if the device runs low on space. ${used}`
          : `Stored in this browser. ${used}`;
    storageActions.replaceChildren();
    if (info.persisted === false)
      storageActions.append(
        btn('Keep permanently', async () => {
          const ok = await requestPersistentStorage();
          toast(ok ? 'Storage is now permanent' : isInstalled() ? 'The browser declined; try again later' : 'The browser declined. Installing the app usually allows it.', 6000);
          void refreshStorage();
        }),
      );
    if (!isInstalled() && canInstall()) storageActions.append(btn('Install app', async () => { await promptInstall(); void refreshStorage(); }, true));

    folderActions.replaceChildren();
    if (!folderSupported()) {
      folderStatus.textContent = 'Choosing a folder is not supported in this browser (works in Chrome/Edge on a computer). Use backups to keep a copy elsewhere.';
    } else {
      const fs = await folderState();
      if (fs.state === 'none') {
        folderStatus.textContent = 'Optionally also save the library (as normal files) and the OCR models in a folder you choose. It survives clearing browser data and can be synced or backed up.';
        folderActions.append(btn('Choose folder…', async () => {
          try {
            const name = await chooseFolder();
            toast(`Saving library to "${name}"`);
            await refresh();
          } catch (e) {
            if ((e as Error).name !== 'AbortError') toast(`Folder: ${(e as Error).message}`);
          }
          void refreshStorage();
        }));
      } else {
        folderStatus.textContent =
          fs.state === 'granted'
            ? `✓ Also saving to folder "${fs.name}" (library + OCR models).`
            : `Folder "${fs.name}" needs your permission again to stay in sync.`;
        if (fs.state === 'needs-permission') folderActions.append(btn('Reconnect', async () => { await reconnectFolder(); await refresh(); void refreshStorage(); }, true));
        else folderActions.append(btn('Sync now', async () => { const r = await syncFolder(); toast(`Synced (${r.restored} restored, ${r.written} written)`); await refresh(); }));
        folderActions.append(btn('Change…', async () => { try { await chooseFolder(); await refresh(); } catch { /* cancelled */ } void refreshStorage(); }));
        folderActions.append(btn('Stop using folder', async () => { await forgetFolder(); toast('Folder disconnected (its files are kept)'); void refreshStorage(); }));
      }
    }
  }

  const storageSection = h(
    'div',
    {},
    h('div', { class: 'sheet-title', style: 'margin-top:16px' }, 'Storage'),
    storageStatus,
    storageActions,
    h('div', { class: 'sheet-title small', style: 'margin-top:10px' }, 'Storage folder'),
    folderStatus,
    folderActions,
    h('div', { class: 'sheet-title small', style: 'margin-top:10px' }, 'Backup'),
    h('div', { class: 'ocr-status faint' }, `Save the whole library as one file (${BACKUP_EXT}) wherever you like, or restore one. Works on every device.`),
    h(
      'div',
      { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:6px' },
      btn('Export library', async () => {
        const b = await exportLibrary();
        download(b.blob, b.name);
        toast(`Exported ${b.count} score${b.count === 1 ? '' : 's'}`);
      }),
      btn('Restore backup…', () => backupInput.click()),
    ),
    backupInput,
  );
  sheet.append(storageSection);

  const REPO = 'https://github.com/gabriel-abrahao/openpauta';
  const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  sheet.append(
    h(
      'div',
      { class: 'about' },
      h('div', { class: 'sheet-title', style: 'margin-top:16px' }, 'About & licenses'),
      h('p', { class: 'about-promise' }, 'Free sheet music and choir practice. No accounts, no subscriptions, no ads — your scores stay on your device.'),
      h(
        'p',
        { class: 'faint' },
        'OpenPauta is free software under the GNU AGPL-3.0-or-later. ',
        link(REPO, 'Source code'),
        ' · ',
        link(`${REPO}/blob/main/THIRD_PARTY_NOTICES.md`, 'Third-party licenses'),
      ),
      h(
        'p',
        { class: 'faint' },
        'Uses alphaTab (MPL-2.0), Bravura font (OFL), Sonivox SoundFont (Apache-2.0), pdf.js, Dexie (Apache-2.0), ' +
          'and for OCR homr (AGPL-3.0), onnxruntime (MIT), Pyodide (MPL-2.0), OpenCV (Apache-2.0), NumPy (BSD). ' +
          'OCR models trained on DeepScoresV2 (CC BY 4.0, Tuggener et al.), OpenScore, GrandStaff, Camera-PrIMuS ' +
          '(non-commercial) and others.',
      ),
    ),
  );

  // Banner when the chosen folder needs permission again (browsers ask after a restart).
  const banner = h('div', { class: 'banner', hidden: true });
  async function refreshBanner() {
    const fs = await folderState().catch(() => ({ state: 'none' as const, name: undefined }));
    banner.hidden = fs.state !== 'needs-permission';
    banner.replaceChildren(
      h('span', {}, `Reconnect folder "${fs.name ?? ''}" to keep your library in sync.`),
      btn('Reconnect', async () => { await reconnectFolder(); await refresh(); void refreshBanner(); }, true),
    );
  }
  void refreshBanner();

  // OCR job that was interrupted (e.g. Android stopped the app in the background).
  const jobBanner = h('div', { class: 'banner', hidden: true });
  async function refreshJobBanner() {
    const job = await getInterruptedJob();
    jobBanner.hidden = !job;
    if (!job) return;
    const ago = Math.max(1, Math.round((Date.now() - job.startedAt) / 60000));
    jobBanner.replaceChildren(
      h('span', {}, `Reading ${job.label} was interrupted ${ago < 60 ? `${ago} min` : `${Math.round(ago / 60)} h`} ago (the app was closed or stopped in the background).`),
      h(
        'div',
        { class: 'sheet-ctrl' },
        btn('Discard', async () => { await discardInterruptedJob(); void refreshJobBanner(); }),
        btn('Resume', async () => {
          await discardInterruptedJob();
          jobBanner.hidden = true;
          await handleFiles([job.file]);
        }, true),
      ),
    );
  }
  void refreshJobBanner();
  const offFolder = onFolderChange(() => void refreshBanner());
  const offInstall = onInstallChange(() => void refreshStorage());
  const onLibChanged = () => void refresh();
  window.addEventListener('library-changed', onLibChanged);

  const openSettings = (open: boolean) => {
    sheet.hidden = !open;
    scrim.hidden = !open;
    if (open) {
      void refreshLocalStatus();
      void refreshStorage();
    }
  };
  scrim.addEventListener('click', () => openSettings(false));

  root.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      h(
        'h1',
        { class: 'brand', 'aria-label': 'OpenPauta · Library' },
        h('img', { class: 'brand-logo', src: `${import.meta.env.BASE_URL}icons/pauta-mark.svg`, alt: '', width: '32', height: '32' }),
        h('span', { class: 'wordmark' }, 'open', h('span', { class: 'wm-pauta' }, 'pauta')),
      ),
      pianoButton(),
      trainingButton(),
      h('button', { class: 'icon-btn light', 'aria-label': 'Settings', onclick: () => openSettings(true) }, '⚙'),
      h('button', { class: 'btn primary add-btn', 'aria-label': 'Add files', title: 'Add files', onclick: () => fileInput.click() }, h('span', { class: 'add-plus' }, '+'), h('span', { class: 'add-text' }, ' Add files')),
    ),
    h('main', { class: 'library' }, jobBanner, banner, h('div', { class: 'lib-tools' }, search, selectBtn), chipRow, listEl),
    selBar,
    fileInput,
    dropHint,
    scrim,
    sheet,
  );
  void refresh().then(handleShared);

  return () => {
    offFolder();
    offInstall();
    window.removeEventListener('library-changed', onLibChanged);
    window.removeEventListener('dragenter', onDragEnter);
    window.removeEventListener('dragleave', onDragLeave);
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('drop', onDrop);
    document.removeEventListener('click', disarm);
    root.classList.remove('dragging');
    document.body.classList.remove('lib-selecting');
  };
}
