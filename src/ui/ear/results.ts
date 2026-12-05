/** Shared results screen of the training area: score count-up, stars, comparison, mixed-up pairs, confetti. */
import './earTheme.css';
import './training.css';
import { computeStars } from '../../ear/progress';
import { answerName } from '../../ear/generator';
import type { Comparison, Mistake } from '../../ear/types';

export interface ResultsOpts {
  correct: number;
  total: number;
  comparison: Comparison;
  mistakes: Mistake[];
  /** Name of an item id for the mixed-up list. */
  nameOf?(id: string): string;
  onAgain(): void;
  onNext?(): void;
  onBack(): void;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function compareText(c: Comparison, correct: number, total: number): string {
  if (c.kind === 'first' || !c.previous) return 'First time on this one';
  const p = c.previous;
  const a = p.total === total ? `${p.correct}` : `${Math.round((p.correct / p.total) * 100)} %`;
  const b = p.total === total ? `${correct}` : `${Math.round((correct / total) * 100)} %`;
  if (c.kind === 'same') return 'Same as last time';
  return c.kind === 'better' ? `Better than last time: ${a} → ${b}` : `A bit lower than last time: ${a} → ${b}`;
}

/** Groups the mistakes into 'Minor 3rd heard as Major 3rd' lines with a count, most frequent first. */
export function mixedUp(mistakes: Mistake[], nameOf: (id: string) => string = answerName): { text: string; n: number }[] {
  const m = new Map<string, { text: string; n: number }>();
  for (const x of mistakes) {
    const k = `${x.asked}>${x.answered}`;
    const e = m.get(k) ?? { text: `${nameOf(x.asked)} heard as ${nameOf(x.answered)}`, n: 0 };
    e.n++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

export function showResults(host: HTMLElement, o: ResultsOpts): { destroy(): void } {
  const root = el('div', 'rs-root ear-root');
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Results');
  const pct = (o.correct / Math.max(1, o.total)) * 100;
  const stars = computeStars(pct);
  const improved = o.comparison.kind === 'better' || (o.comparison.isBest && o.comparison.kind !== 'first');

  if (improved && !reduced()) {
    const conf = el('div', 'rs-confetti');
    conf.setAttribute('aria-hidden', 'true');
    const colors = ['#D85A30', '#1D9E75', '#378ADD', '#BA7517', '#7F77DD', '#D4537E', '#639922'];
    for (let i = 0; i < 26; i++) {
      const p = el('i');
      p.style.left = `${(i * 37 + 7) % 100}%`;
      p.style.setProperty('--c', colors[i % colors.length]);
      p.style.setProperty('--d', `${((i * 53) % 90) / 100}s`);
      p.style.setProperty('--t', `${2.2 + ((i * 29) % 14) / 10}s`);
      p.style.setProperty('--x', `${((i * 41) % 120) - 60}px`);
      p.style.setProperty('--r', `${360 + ((i * 67) % 540)}deg`);
      conf.append(p);
    }
    root.append(conf);
  }

  root.append(el('h2', 'ear-title rs-title', stars === 3 ? 'Perfect!' : stars >= 1 ? 'Well done' : 'Keep practising'));
  const score = el('div', 'rs-score');
  score.dataset.role = 'score';
  const num = el('span', '', reduced() ? String(o.correct) : '0');
  score.append(num, el('small', '', ` / ${o.total}`));
  score.setAttribute('aria-label', `${o.correct} of ${o.total}`);
  root.append(score);
  if (!reduced() && o.correct > 0) {
    const t0 = performance.now();
    const dur = Math.min(900, 140 * o.correct + 250);
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      num.textContent = String(Math.round(o.correct * (1 - Math.pow(1 - k, 3))));
      if (k < 1 && root.isConnected) requestAnimationFrame(tick);
      else num.textContent = String(o.correct);
    };
    requestAnimationFrame(tick);
  } else num.textContent = String(o.correct);

  const st = el('div', 'rs-stars');
  st.dataset.stars = String(stars);
  st.setAttribute('role', 'img');
  st.setAttribute('aria-label', `${stars} of 3 stars`);
  for (let i = 0; i < 3; i++) {
    const s = el('i', i < stars ? 'on' : '');
    s.style.setProperty('--d', `${0.35 + i * 0.22}s`);
    st.append(s);
  }
  root.append(st);

  const cmp = el('div', `rs-compare ${o.comparison.kind}`, compareText(o.comparison, o.correct, o.total));
  cmp.dataset.kind = o.comparison.kind;
  root.append(cmp);
  if (o.comparison.isBest && o.comparison.kind !== 'first') root.append(el('div', 'rs-best', 'New best!'));

  const mix = mixedUp(o.mistakes, o.nameOf);
  if (mix.length) {
    const box = el('div', 'rs-mix');
    box.append(el('h3', '', 'Mixed up'));
    const ul = el('ul');
    for (const m of mix.slice(0, 8)) {
      const li = el('li');
      li.append(el('span', '', m.text), el('b', '', m.n > 1 ? `× ${m.n}` : ''));
      ul.append(li);
    }
    if (mix.length > 8) ul.append(el('li', '', `and ${mix.length - 8} more`));
    box.append(ul);
    root.append(box);
  }

  const btns = el('div', 'rs-btns');
  const mk = (label: string, act: string, primary: boolean, fn: () => void) => {
    const b = el('button', `ear-btn big block${primary ? ' primary' : ''}`, label);
    b.type = 'button';
    b.dataset.act = act;
    b.onclick = fn;
    btns.append(b);
  };
  mk('Again', 'again', !o.onNext, o.onAgain);
  if (o.onNext) mk('Next level', 'next-level', true, o.onNext);
  mk('Back to training', 'back', false, o.onBack);
  root.append(btns);
  host.append(root);
  (root.querySelector('[data-act="again"], [data-act="next-level"]') as HTMLElement | null)?.focus({ preventScroll: true });
  return { destroy: () => root.remove() };
}
