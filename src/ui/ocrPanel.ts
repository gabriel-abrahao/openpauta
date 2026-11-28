import type { OcrProgress } from '../omr/protocol';
import { h } from './dom';
import { sheetHandle } from './sheet';

export const fmtMB = (b: number) => `${Math.max(1, Math.round(b / 1e6))} MB`;

export function fmtDuration(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '';
  if (sec < 50) return `${Math.max(5, Math.round(sec / 5) * 5)} s`;
  const m = Math.round(sec / 60);
  return m <= 1 ? 'about 1 min' : `about ${m} min`;
}
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export interface ConsentInfo {
  missingBytes: number;
  totalBytes: number;
  pages: number;
  secPerPage: number;
  measured: boolean;
}

/** Explains what will happen (download size, time) before anything heavy is loaded. */
export function askOcrConsent(info: ConsentInfo): Promise<boolean> {
  return new Promise((resolve) => {
    const scrim = h('div', { class: 'scrim' });
    const done = (v: boolean) => {
      scrim.remove();
      sheet.remove();
      resolve(v);
    };
    const est = info.pages * info.secPerPage;
    const sheet = h(
      'div',
      { class: 'sheet', role: 'dialog', 'aria-label': 'Read sheet music on this device' },
      sheetHandle({ id: 'ocrConsent', onClose: () => done(false) }),
      h('div', { class: 'sheet-title' }, 'Read sheet music on this device?'),
      h(
        'ul',
        { class: 'ocr-facts' },
        info.missingBytes > 0
          ? h(
              'li',
              {},
              h('b', {}, `One-time download: ${fmtMB(info.missingBytes)}`),
              info.missingBytes < info.totalBytes ? ` (of ${fmtMB(info.totalBytes)}, the rest is already here)` : '',
              '. Kept on this device, so later OCR works offline. Wi-Fi recommended.',
            )
          : h('li', {}, 'OCR engine already downloaded — nothing to download.'),
        h(
          'li',
          {},
          h('b', {}, `Recognition: ${fmtDuration(est)}`),
          ` for ${info.pages} page${info.pages === 1 ? '' : 's'} `,
          info.measured ? '(based on earlier runs on this device).' : '(first-time estimate; phones can be slower).',
        ),
        h('li', {}, 'Keep this screen open while it runs. You can cancel at any time.'),
        h('li', { class: 'faint' }, 'The result is a draft: check it, OCR makes mistakes (especially rhythms).'),
      ),
      h(
        'div',
        { class: 'sheet-ctrl', style: 'justify-content:flex-end;margin-top:8px' },
        h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => done(true) }, info.missingBytes > 0 ? 'Download & start' : 'Start'),
      ),
    );
    scrim.addEventListener('click', () => done(false));
    document.body.append(scrim, sheet);
  });
}

type StepKey = 'download' | 'start' | 'recognize';
type StepState = 'todo' | 'active' | 'done' | 'skip';

/**
 * Progress panel for OCR: shows the steps (download → start engine → recognize),
 * a progress bar (determinate when we know, animated otherwise), elapsed time and an estimate.
 */
const PANEL_PREFS = 'smp.ocrPanel';
type PanelPrefs = { collapsed?: boolean; top?: boolean };
function loadPanelPrefs(): PanelPrefs {
  try {
    return JSON.parse(localStorage.getItem(PANEL_PREFS) ?? '{}') as PanelPrefs;
  } catch {
    return {};
  }
}
function savePanelPrefs(p: PanelPrefs) {
  try {
    localStorage.setItem(PANEL_PREFS, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export class OcrPanel {
  private el: HTMLElement;
  private mini: HTMLElement;
  private prefs = loadPanelPrefs();
  private collapseBtn: HTMLElement;
  private moveBtn: HTMLElement;
  private onResize = () => this.place();
  private bar: HTMLElement;
  private barWrap: HTMLElement;
  private detail: HTMLElement;
  private timeEl: HTMLElement;
  private steps = new Map<StepKey, HTMLElement>();
  private started = performance.now();
  private pageStarted = 0;
  private stage: OcrProgress['stage'] | 'idle' = 'idle';
  private page = 0;
  private pages = 1;
  private dl = { loaded: 0, total: 0, t0: 0, l0: 0 };
  private timer: number;
  private lastDetail = '';
  /** Called with the one-line summary (same text as the collapsed panel) whenever it is refreshed. */
  onSummary?: (text: string) => void;

  constructor(
    title: string,
    opts: { downloadBytes: number; pages: number; secPerPage: number; onCancel?: () => void; serverMode?: boolean; extra?: Node },
  ) {
    this.pages = opts.pages;
    const step = (key: StepKey, label: string, state: StepState) => {
      const li = h('li', { class: `ocr-step ${state}` }, h('span', { class: 'ocr-dot' }), label);
      this.steps.set(key, li);
      return li;
    };
    this.bar = h('div', { class: 'ocr-bar-fill' });
    this.barWrap = h('div', { class: 'ocr-bar indeterminate' }, this.bar);
    this.detail = h('div', { class: 'ocr-detail' }, 'Preparing…');
    this.timeEl = h('div', { class: 'ocr-time faint' }, '');
    // Collapsed: one line with the essentials. Tap it to expand again.
    this.mini = h('div', { class: 'ocr-mini', role: 'button', tabindex: '0', 'aria-label': 'Show details' }, '');
    this.mini.addEventListener('click', () => this.setCollapsed(false));
    this.collapseBtn = h('button', { class: 'ocr-icon', onclick: () => this.setCollapsed(!this.prefs.collapsed) });
    this.moveBtn = h('button', { class: 'ocr-icon', onclick: () => this.setTop(!this.prefs.top) });
    const handle = h('div', { class: 'ocr-handle', 'aria-hidden': 'true' });
    handle.addEventListener('click', () => this.setCollapsed(!this.prefs.collapsed));
    this.el = h(
      'div',
      { class: 'ocr-panel', role: 'status', 'aria-live': 'polite' },
      handle,
      h(
        'div',
        { class: 'ocr-head' },
        h('div', { class: 'ocr-title' }, title),
        h(
          'div',
          { class: 'ocr-head-actions' },
          this.moveBtn,
          this.collapseBtn,
          opts.onCancel ? h('button', { class: 'link-btn', onclick: opts.onCancel }, 'Cancel') : null,
        ),
      ),
      this.mini,
      h(
        'ol',
        { class: 'ocr-steps' },
        opts.serverMode ? null : step('download', opts.downloadBytes > 0 ? `Download OCR engine (${fmtMB(opts.downloadBytes)}, once)` : 'OCR engine downloaded', opts.downloadBytes > 0 ? 'todo' : 'done'),
        opts.serverMode ? null : step('start', 'Start OCR engine', 'todo'),
        opts.pages > 0
          ? step('recognize', `Recognize ${opts.pages} page${opts.pages === 1 ? '' : 's'} (${fmtDuration(opts.pages * opts.secPerPage)})`, 'todo')
          : null,
      ),
      this.barWrap,
      this.detail,
      this.timeEl,
      opts.extra ?? null,
    );
    this.secPerPage = opts.secPerPage;
    document.body.append(this.el);
    this.applyPrefs();
    window.addEventListener('resize', this.onResize);
    this.timer = window.setInterval(() => this.tick(), 500);
    if (opts.serverMode) {
      this.setStep('recognize', 'active');
      this.stage = 'page';
      this.page = 1;
      this.pageStarted = performance.now();
      this.detail.textContent = 'Sending to the OCR server…';
    }
  }

  private secPerPage: number;

  private setCollapsed(v: boolean) {
    this.prefs.collapsed = v;
    savePanelPrefs(this.prefs);
    this.applyPrefs();
  }

  private setTop(v: boolean) {
    this.prefs.top = v;
    savePanelPrefs(this.prefs);
    this.applyPrefs();
  }

  private applyPrefs() {
    const { collapsed = false, top = false } = this.prefs;
    this.el.classList.toggle('collapsed', collapsed);
    this.el.classList.toggle('at-top', top);
    this.collapseBtn.textContent = collapsed ? '▴' : '▾';
    if (top) this.collapseBtn.textContent = collapsed ? '▾' : '▴';
    this.collapseBtn.setAttribute('aria-label', collapsed ? 'Show details' : 'Minimize');
    this.collapseBtn.title = collapsed ? 'Show details' : 'Minimize';
    this.moveBtn.textContent = top ? '⤓' : '⤒';
    this.moveBtn.setAttribute('aria-label', top ? 'Move to bottom' : 'Move to top');
    this.moveBtn.title = top ? 'Move to bottom' : 'Move to top';
    this.place();
  }

  /** At the top, sit just below the app's top bar (whose height varies, e.g. in landscape). */
  private place() {
    if (!this.prefs.top) {
      this.el.style.top = '';
      return;
    }
    const bar = document.querySelector('.topbar');
    const y = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    this.el.style.top = `${Math.round(y + 8)}px`;
  }

  private setStep(key: StepKey, state: StepState) {
    const li = this.steps.get(key);
    if (li) li.className = `ocr-step ${state}`;
  }

  update(p: OcrProgress) {
    const now = performance.now();
    switch (p.stage) {
      case 'prepare':
        this.detail.textContent = p.detail;
        break;
      case 'download':
        this.setStep('download', 'active');
        if (this.stage !== 'download') this.dl = { loaded: 0, total: p.total, t0: now, l0: p.loaded };
        this.dl.loaded = p.loaded;
        this.dl.total = p.total;
        break;
      case 'start':
        this.setStep('download', 'done');
        this.setStep('start', 'active');
        this.lastDetail = p.detail;
        break;
      case 'ready':
        this.setStep('download', 'done');
        this.setStep('start', 'done');
        this.detail.textContent = this.pages > 0 ? 'Engine ready' : 'Ready';
        break;
      case 'page':
        this.setStep('download', 'done');
        this.setStep('start', 'done');
        this.setStep('recognize', 'active');
        if (p.page !== this.page) this.pageStarted = now;
        this.page = p.page;
        this.pages = p.pages;
        this.lastDetail = p.detail;
        break;
    }
    this.stage = p.stage;
    this.tick();
  }

  private setBar(fraction: number | null) {
    this.barWrap.classList.toggle('indeterminate', fraction === null);
    this.bar.style.width = fraction === null ? '' : `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  }

  private tick() {
    const now = performance.now();
    const elapsed = (now - this.started) / 1000;
    let eta = NaN;
    if (this.stage === 'download') {
      const { loaded, total, t0, l0 } = this.dl;
      const secs = (now - t0) / 1000;
      const rate = secs > 1 ? (loaded - l0) / secs : 0; // bytes/s (cache hits count too)
      this.setBar(total ? loaded / total : null);
      this.detail.textContent = `Downloading: ${fmtMB(loaded)} of ${fmtMB(total)}${rate > 0 ? ` · ${(rate / 1e6).toFixed(1)} MB/s` : ''}`;
      if (rate > 0) eta = (total - loaded) / rate + 10 + this.pages * this.secPerPage;
    } else if (this.stage === 'start') {
      this.setBar(null);
      this.detail.textContent = `${this.lastDetail}… (usually 5–20 s)`;
      eta = this.pages * this.secPerPage + 10;
    } else if (this.stage === 'page' || this.stage === 'ready') {
      const inPage = this.pageStarted ? (now - this.pageStarted) / 1000 : 0;
      const pageFrac = Math.min(0.95, inPage / this.secPerPage);
      this.setBar(((Math.max(1, this.page) - 1 + pageFrac) / this.pages));
      this.detail.textContent = `Page ${Math.max(1, this.page)} of ${this.pages}${this.lastDetail ? ` · ${this.lastDetail}` : ''}`;
      eta = (this.pages - Math.max(1, this.page)) * this.secPerPage + Math.max(0, this.secPerPage - inPage);
      if (inPage > this.secPerPage) eta = NaN; // running longer than expected: don't promise
    }
    const left = isFinite(eta) ? ` · ${fmtDuration(eta)} left` : this.stage === 'page' ? ' · taking longer than usual, still working…' : '';
    this.timeEl.textContent = `Running ${clock(elapsed)}${left}`;
    const pct = this.bar.style.width && !this.barWrap.classList.contains('indeterminate') ? ` · ${this.bar.style.width}` : '';
    const short = (this.detail.textContent ?? '').split(' · ')[0];
    this.mini.textContent = `${short}${pct}${isFinite(eta) ? ` · ${fmtDuration(eta)} left` : ''}`;
    this.onSummary?.(this.mini.textContent);
  }

  close() {
    clearInterval(this.timer);
    window.removeEventListener('resize', this.onResize);
    this.el.remove();
  }
}
