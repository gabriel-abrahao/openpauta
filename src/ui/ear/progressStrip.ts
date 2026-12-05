import './earTheme.css';
import './wheel.css';

export type SegState = 'right' | 'wrong' | 'current' | 'todo';
export interface ProgressStrip {
  el: HTMLElement;
  /** Set one segment (0-based). 'current' also updates the text slot to 'N of total' unless setText was used. */
  set(index: number, state: SegState): void;
  setTotal(n: number): void;
  /** Free text under the strip (e.g. '4 of 10'). Pass null to go back to the automatic 'N of total'. */
  setText(text: string | null): void;
  destroy(): void;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Segments: one row up to 25, two rows above; thinner dots above 25 so up to 50 fit on a 360 px line. */
export function createProgressStrip(host: HTMLElement, total: number): ProgressStrip {
  const el = document.createElement('div');
  el.className = 'ear-strip';
  const grid = document.createElement('div');
  grid.className = 'ear-strip-grid';
  grid.setAttribute('role', 'progressbar');
  const text = document.createElement('div');
  text.className = 'ear-strip-text';
  text.setAttribute('aria-live', 'polite');
  el.append(grid, text);
  host.append(el);

  let n = 0;
  let segs: HTMLElement[] = [];
  const states: SegState[] = [];
  let custom: string | null = null;
  let currentIdx = -1;

  function layout() {
    el.classList.toggle('dense', n > 12 && n <= 25);
    el.classList.toggle('dots', n > 25);
    grid.style.setProperty('--cols', String(n > 25 ? Math.ceil(n / 2) : n));
    grid.setAttribute('aria-valuemax', String(n));
  }
  function setTotal(t: number) {
    n = Math.max(0, Math.floor(t));
    grid.replaceChildren();
    segs = [];
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.className = `ear-seg ${states[i] ?? 'todo'}`;
      segs.push(s);
      grid.append(s);
    }
    states.length = n;
    for (let i = 0; i < n; i++) states[i] ??= 'todo';
    layout();
    refreshText();
  }
  function refreshText() {
    text.textContent = custom ?? (currentIdx >= 0 && currentIdx < n ? `${currentIdx + 1} of ${n}` : '');
  }
  function set(i: number, st: SegState) {
    const s = segs[i];
    if (!s) return;
    const prev = states[i];
    states[i] = st;
    s.className = `ear-seg ${st}`;
    if (st === 'current') { currentIdx = i; grid.setAttribute('aria-valuenow', String(i + 1)); refreshText(); }
    if ((st === 'right' || st === 'wrong') && prev !== st && !reduced() && s.animate) {
      s.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.6, 1.9)', offset: .45 }, { transform: 'scale(1)' }], { duration: 340, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    }
  }
  setTotal(total);
  return {
    el, set, setTotal,
    setText(t) { custom = t; refreshText(); },
    destroy() { el.remove(); },
  };
}
