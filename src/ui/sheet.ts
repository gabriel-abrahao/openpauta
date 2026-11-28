/**
 * Bottom-sheet grab handle: tap to close, drag to resize (or drag down / flick to close).
 * The chosen size is remembered per sheet type (localStorage) and applied as a max-height,
 * so a sheet never grows beyond its content and scrolls when it is smaller than it.
 *
 * Usage: put `sheetHandle({ id: 'mixer', onClose })` as the first child of a `.sheet`.
 */

const KEY = (id: string) => `smp.sheetH.${id}`;
/** Tallest a sheet may get: below the app's top bar and the safe area. */
const MAX_CSS = 'calc(100dvh - 72px - env(safe-area-inset-top))';
const MIN_KEEP = 120; // px: smaller than this on release → close
const TAP_SLOP = 6; // px of movement still counted as a tap
const FLICK_SPEED = 0.9; // px/ms downward

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function loadFrac(id: string): number | null {
  try {
    const v = Number(localStorage.getItem(KEY(id)));
    return v > 0 && v <= 1 ? v : null;
  } catch {
    return null;
  }
}

function saveFrac(id: string, frac: number) {
  try {
    localStorage.setItem(KEY(id), frac.toFixed(4));
  } catch {
    /* ignore */
  }
}

function applySaved(sheet: HTMLElement, id: string) {
  const frac = loadFrac(id);
  sheet.style.maxHeight = frac ? `min(${(frac * 100).toFixed(2)}dvh, ${MAX_CSS})` : '';
}

function maxHeightPx(): number {
  const bar = document.querySelector('.topbar');
  const top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
  return Math.max(200, window.innerHeight - Math.max(top, 16) - 8);
}

export interface SheetHandleOptions {
  /** Key for remembering the size, e.g. 'mixer', 'myVoice', 'settings'. */
  id: string;
  /** Close the sheet (same as tapping the backdrop). */
  onClose: () => void;
}

export function sheetHandle({ id, onClose }: SheetHandleOptions): HTMLElement {
  const pill = document.createElement('div');
  pill.className = 'sheet-handle';
  const zone = document.createElement('div');
  zone.className = 'sheet-drag';
  zone.setAttribute('role', 'button');
  zone.tabIndex = 0;
  zone.setAttribute('aria-label', 'Close (drag to resize)');
  zone.title = 'Tap to close · drag to resize';
  zone.append(pill);

  const sheetOf = () => zone.closest('.sheet') as HTMLElement | null;
  // The sheet element exists once the surrounding h(...) call has finished.
  queueMicrotask(() => {
    const s = sheetOf();
    if (s) applySaved(s, id);
  });

  const close = () => {
    const sheet = sheetOf();
    if (!sheet || reducedMotion()) return onClose();
    sheet.classList.add('sheet-closing');
    sheet.style.transform = 'translateY(100%)';
    window.setTimeout(() => {
      onClose();
      // Persistent sheets are only hidden: restore them for the next opening.
      sheet.classList.remove('sheet-closing', 'sheet-dragging');
      sheet.style.transform = '';
      applySaved(sheet, id);
    }, 180);
  };

  let drag: { y0: number; h0: number; max: number; last: { y: number; t: number }[]; moved: boolean } | null = null;

  zone.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const sheet = sheetOf();
    if (!sheet) return;
    e.preventDefault();
    zone.setPointerCapture(e.pointerId);
    drag = { y0: e.clientY, h0: sheet.getBoundingClientRect().height, max: maxHeightPx(), last: [{ y: e.clientY, t: e.timeStamp }], moved: false };
    sheet.classList.add('sheet-dragging');
  });

  zone.addEventListener('pointermove', (e) => {
    const sheet = sheetOf();
    if (!drag || !sheet) return;
    const dy = e.clientY - drag.y0;
    if (Math.abs(dy) > TAP_SLOP) drag.moved = true;
    if (!drag.moved) return;
    const h = Math.max(0, Math.min(drag.max, drag.h0 - dy));
    sheet.style.maxHeight = `${Math.round(h)}px`;
    drag.last.push({ y: e.clientY, t: e.timeStamp });
    if (drag.last.length > 6) drag.last.shift();
  });

  const end = (e: PointerEvent, cancelled = false) => {
    const sheet = sheetOf();
    if (!drag || !sheet) return;
    const d = drag;
    drag = null;
    sheet.classList.remove('sheet-dragging');
    if (cancelled) return applySaved(sheet, id);
    if (!d.moved) return close(); // a tap on the handle closes, like tapping outside
    const h = sheet.getBoundingClientRect().height;
    const first = d.last[0];
    const dt = Math.max(1, e.timeStamp - first.t);
    const speed = (e.clientY - first.y) / dt; // px/ms, positive = downward
    if (h < Math.max(MIN_KEEP, d.h0 * 0.25) || (speed > FLICK_SPEED && e.clientY - d.y0 > 40)) return close();
    saveFrac(id, Math.min(1, h / window.innerHeight));
    applySaved(sheet, id);
  };
  zone.addEventListener('pointerup', (e) => end(e));
  zone.addEventListener('pointercancel', (e) => end(e, true));
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  return zone;
}
