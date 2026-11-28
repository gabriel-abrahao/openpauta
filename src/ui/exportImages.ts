/**
 * "Export images…": renders a subset of tracks to PNG pages sized for a phone held
 * sideways (or another preset). Pages are cut only between systems, so no system is
 * split, and the whole rendered score is covered (incl. alphaTab's attribution, which
 * must stay visible). Transposition and renamed tracks are applied.
 */
import * as alphaTab from '@coderline/alphatab';
import { strToU8, zipSync } from 'fflate';
import type { ScorePrefs } from '../library/db';
import { transposeFifths } from '../player/keys';
import { download } from '../storage/backup';
import { h, toast } from './dom';
import { sheetHandle } from './sheet';

export interface ExportContext {
  title: string;
  subtitle?: string;
  data: Uint8Array;
  prefs: ScorePrefs;
  /** Display names (renames applied), by track index. */
  trackLabels: string[];
}

interface Preset {
  id: string;
  label: string;
  w: number;
  h: number;
}

function presets(): Preset[] {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const long = Math.round(Math.max(screen.width, screen.height) * dpr);
  const short = Math.round(Math.min(screen.width, screen.height) * dpr);
  const list: Preset[] = [
    { id: 'device-land', label: `This screen, landscape (${long}×${short})`, w: long, h: short },
    { id: 'phone-land', label: 'Phone landscape (2400×1080)', w: 2400, h: 1080 },
    { id: 'fhd-land', label: 'Full HD landscape (1920×1080)', w: 1920, h: 1080 },
    { id: 'tablet-land', label: 'Tablet landscape (2560×1600)', w: 2560, h: 1600 },
    { id: 'device-port', label: `This screen, portrait (${short}×${long})`, w: short, h: long },
  ];
  // Drop degenerate "this screen" entries (e.g. tiny or unknown screens).
  return list.filter((p) => !p.id.startsWith('device') || (p.w >= 800 && p.h >= 600));
}

/** Output pixels per layout (CSS) pixel, relative to the short side: bigger = larger staves, fewer per image. */
const SIZES = { small: 1.8, medium: 2.2, large: 2.7 } as const;
type SizeKey = keyof typeof SIZES;

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60);

export interface RenderOptions {
  tracks: number[];
  width: number;
  height: number;
  size: SizeKey;
  title: boolean;
  onProgress?: (text: string) => void;
}

/** Render the chosen tracks and slice them into PNG pages. */
export async function renderTrackImages(ctx: ExportContext, o: RenderOptions): Promise<Blob[]> {
  const k = (Math.min(o.width, o.height) / 1080) * SIZES[o.size]; // output px per layout px
  const layoutWidth = Math.round(o.width / k);
  const pageHeightCss = o.height / k;

  const host = h('div', {
    style: `position:fixed;left:-${layoutWidth + 5000}px;top:0;width:${layoutWidth}px;background:#fff;pointer-events:none`,
    'aria-hidden': 'true',
  });
  const surface = h('div');
  host.append(surface);
  document.body.append(host);

  const api = new alphaTab.AlphaTabApi(surface, {
    core: {
      fontDirectory: new URL('font/', document.baseURI).href,
      engine: 'html5', // canvas: draws with the loaded music font, easy to rasterize
      useWorkers: false,
      enableLazyLoading: false,
    },
    display: {
      layoutMode: alphaTab.LayoutMode.Page,
      scale: 1,
      // Second voices are drawn faded by default; on a phone image they should be as readable as the rest.
      resources: { secondaryGlyphColor: '#000000' },
    },
    player: { playerMode: alphaTab.PlayerMode.Disabled },
  });
  try {
    o.onProgress?.('Laying out the score…');
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(ctx.data, api.settings);
    score.title = ctx.title;
    if (ctx.subtitle) score.subTitle = ctx.subtitle;
    // Track names (renames) and transposition, as in the score view.
    score.tracks.forEach((t, i) => {
      // Line breaks from the file are for its own (portrait) page; reflow to the image width instead.
      (t as unknown as { lineBreaks?: Set<number> }).lineBreaks = undefined;
      const name = ctx.trackLabels[i];
      if (name) {
        t.name = name;
        t.shortName = name;
      }
    });
    const tr = ctx.prefs.transpose ?? 0;
    api.settings.notation.transpositionPitches = score.tracks.map(() => tr);
    if (tr)
      for (const t of score.tracks)
        for (const st of t.staves) for (const bar of st.bars) bar.keySignature = transposeFifths(Number(bar.keySignature), tr) as never;
    if (!o.title)
      for (const el of [
        alphaTab.NotationElement.ScoreTitle,
        alphaTab.NotationElement.ScoreSubTitle,
        alphaTab.NotationElement.ScoreArtist,
        alphaTab.NotationElement.ScoreAlbum,
        alphaTab.NotationElement.ScoreWords,
        alphaTab.NotationElement.ScoreMusic,
        alphaTab.NotationElement.ScoreWordsAndMusic,
        alphaTab.NotationElement.ScoreCopyright,
      ])
        api.settings.notation.elements.set(el, false);
    api.updateSettings();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Rendering timed out')), 60000);
      api.renderFinished.on(() => {
        clearTimeout(timer);
        resolve();
      });
      api.error.on((e) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      });
      api.renderScore(score, o.tracks);
    });
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    // Partial canvases and their positions (layout px) relative to the surface.
    const base = surface.getBoundingClientRect();
    const parts = [...surface.querySelectorAll('canvas')].map((c) => {
      const r = c.getBoundingClientRect();
      return { c, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
    });
    const totalHeight = Math.max(surface.scrollHeight, ...parts.map((p) => p.y + p.h));

    // Page breaks only between systems; the pages together cover everything.
    const systems = [...(api.boundsLookup?.staffSystems ?? [])]
      .map((s) => s.realBounds)
      .sort((a, b) => a.y - b.y);
    const pages: { top: number; bottom: number }[] = [];
    let top = 0;
    let count = 0;
    // A page may shrink a little (to 85 %) to fit one more system, instead of leaving half of it empty.
    const fitHeight = pageHeightCss / 0.85;
    for (const s of systems) {
      if (count > 0 && s.y + s.h - top > fitHeight) {
        pages.push({ top, bottom: s.y });
        top = s.y;
        count = 0;
      }
      count++;
    }
    pages.push({ top, bottom: totalHeight });

    const out: Blob[] = [];
    for (const [i, p] of pages.entries()) {
      o.onProgress?.(`Drawing image ${i + 1} of ${pages.length}…`);
      const canvas = document.createElement('canvas');
      canvas.width = o.width;
      canvas.height = o.height;
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, o.width, o.height);
      // Too tall for one image (very large system or trailing area): shrink to fit, centred.
      const span = p.bottom - p.top;
      const kp = span * k > o.height ? o.height / span : k;
      const ox = (o.width - layoutWidth * kp) / 2;
      for (const part of parts) {
        if (part.y + part.h <= p.top || part.y >= p.bottom) continue;
        g.drawImage(part.c, ox + part.x * kp, (part.y - p.top) * kp, part.w * kp, part.h * kp);
      }
      // Clear what belongs to the next page (parts can extend beyond the break).
      g.fillStyle = '#fff';
      const cut = span * kp;
      if (cut < o.height) g.fillRect(0, cut, o.width, o.height - cut);
      out.push(await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png')));
    }
    return out;
  } finally {
    api.destroy();
    host.remove();
  }
}

/** The export sheet (opened from the score's ⚙ settings). */
export function openExportSheet(ctx: ExportContext, shownTracks: number[]): void {
  const scrim = h('div', { class: 'scrim' });
  const close = () => {
    scrim.remove();
    sheet.remove();
  };
  scrim.addEventListener('click', close);

  const checks = ctx.trackLabels.map((name, i) => {
    const cb = h('input', { type: 'checkbox', 'aria-label': name });
    cb.checked = shownTracks.includes(i);
    return { cb, row: h('label', { class: 'export-track' }, cb, h('span', {}, name)) };
  });
  const list = presets();
  const presetSel = h('select', { class: 'select', 'aria-label': 'Image size' }, ...list.map((p) => h('option', { value: p.id }, p.label)));
  const sizeSel = h(
    'select',
    { class: 'select', 'aria-label': 'Staff size' },
    h('option', { value: 'small' }, 'Small (more per image)'),
    h('option', { value: 'medium' }, 'Medium'),
    h('option', { value: 'large' }, 'Large (easier to read)'),
  );
  sizeSel.value = 'medium';
  const titleCb = h('input', { type: 'checkbox', 'aria-label': 'Include title' });
  titleCb.checked = true;
  const statusEl = h('div', { class: 'ocr-status faint' }, '');
  const resultEl = h('div', { class: 'export-result' });
  const createBtn = h('button', { class: 'btn primary' }, 'Create images');

  const transpose = ctx.prefs.transpose ?? 0;
  const sheet = h(
    'div',
    { class: 'sheet export-sheet', role: 'dialog', 'aria-label': 'Export images' },
    sheetHandle({ id: 'exportImages', onClose: close }),
    h('div', { class: 'sheet-title' }, 'Export images'),
    h('div', { class: 'ocr-status faint' }, `PNG pages for reading on a phone held sideways${transpose ? ` · transposed ${transpose > 0 ? '+' : '−'}${Math.abs(transpose)}` : ''}.`),
    h('div', { class: 'sheet-label', style: 'margin-top:8px' }, 'Tracks'),
    h('div', { class: 'export-tracks' }, ...checks.map((c) => c.row)),
    h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, 'Size'), presetSel),
    h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, 'Staves'), sizeSel),
    h('div', { class: 'sheet-row' }, h('div', { class: 'sheet-label' }, 'Title on first image'), titleCb),
    statusEl,
    resultEl,
    h('div', { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:8px' }, h('button', { class: 'btn', onclick: close }, 'Close'), createBtn),
  );
  document.body.append(scrim, sheet);

  createBtn.addEventListener('click', async () => {
    const tracks = checks.flatMap((c, i) => (c.cb.checked ? [i] : []));
    if (!tracks.length) {
      statusEl.textContent = 'Choose at least one track.';
      return;
    }
    const preset = list.find((p) => p.id === presetSel.value) ?? list[0];
    createBtn.disabled = true;
    resultEl.replaceChildren();
    try {
      const t0 = performance.now();
      const blobs = await renderTrackImages(ctx, {
        tracks,
        width: preset.w,
        height: preset.h,
        size: sizeSel.value as SizeKey,
        title: titleCb.checked,
        onProgress: (t) => (statusEl.textContent = t),
      });
      const trackPart = tracks.length === ctx.trackLabels.length ? 'All tracks' : tracks.map((i) => ctx.trackLabels[i]).join(', ');
      const stem = `${safe(ctx.title)} - ${safe(trackPart)}`;
      const files = blobs.map((b, i) => new File([b], `${stem} - ${String(i + 1).padStart(2, '0')}.png`, { type: 'image/png' }));
      statusEl.textContent = `${files.length} image${files.length === 1 ? '' : 's'} (${preset.w}×${preset.h}) ready in ${((performance.now() - t0) / 1000).toFixed(1)} s.`;
      showResult(resultEl, files, stem);
    } catch (e) {
      statusEl.textContent = `Export failed: ${(e as Error).message}`;
    } finally {
      createBtn.disabled = false;
    }
  });
}

function showResult(el: HTMLElement, files: File[], stem: string) {
  const urls: string[] = [];
  const thumbs = h(
    'div',
    { class: 'export-thumbs' },
    ...files.map((f) => {
      const u = URL.createObjectURL(f);
      urls.push(u);
      return h('img', { src: u, alt: f.name, class: 'export-thumb' });
    }),
  );
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files });
  const share = canShare
    ? h(
        'button',
        {
          class: 'btn primary',
          onclick: () => void navigator.share({ files, title: stem }).catch((e) => e.name !== 'AbortError' && toast(`Share failed: ${e.message}`)),
        },
        'Share…',
      )
    : null;
  const save = h(
    'button',
    {
      class: canShare ? 'btn' : 'btn primary',
      onclick: async () => {
        if (files.length === 1) return download(files[0], files[0].name);
        const zip: Record<string, Uint8Array> = {};
        for (const f of files) zip[f.name] = new Uint8Array(await f.arrayBuffer());
        zip['README.txt'] = strToU8('Exported with Sheet Music Player. Rendered with alphaTab (alphatab.net).\n');
        download(new Blob([zipSync(zip, { level: 0 }) as BlobPart], { type: 'application/zip' }), `${stem}.zip`);
      },
    },
    files.length === 1 ? 'Download' : `Download (${files.length} as .zip)`,
  );
  el.replaceChildren(thumbs, h('div', { class: 'sheet-ctrl wrap', style: 'justify-content:flex-end;margin-top:6px' }, share, save));
  // Object URLs are freed when the sheet's images are gone.
  const obs = new MutationObserver(() => {
    if (!document.body.contains(el)) {
      urls.forEach((u) => URL.revokeObjectURL(u));
      obs.disconnect();
    }
  });
  obs.observe(document.body, { childList: true });
}
