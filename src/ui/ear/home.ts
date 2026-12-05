/** Training home: section cards (Intervals, Chords, Progressions, Sheet reading) with level chips, stars and a 'next' marker. */
import './earTheme.css';
import './training.css';
import { CUSTOM_ID, type ExerciseKey, type ProgressSummary, type SectionId } from '../../ear/types';
import { SECTIONS, customLevel, exerciseKey, levelsFor } from '../../ear/levels';
import { getAllSummaries, suggestNext } from '../../ear/progress';
import { loadCustomSelection } from '../../ear/settings';
import { itemsFor } from '../../ear/theory';
import { LEVELS as SHEET_LEVELS, SHEET_SECTION, customLevel as sheetCustomLevel } from '../../sheettrainer/levels';
import { loadCustomConfig, loadRhythmCustomConfig, saveRhythmCustomConfig } from '../../sheettrainer/settings';
import { RHYTHM_LEVELS, customRhythmLevel } from '../../sheettrainer/rhythmLevels';
import { chordsIcon, earIcon, keysIcon } from '../earIcon';
import { openCustomChooser } from './customChooser';
import { openEarOptions } from './optionsSheet';
import { PROG_LEVELS, customProgLevel } from '../../ear/progressions/levels';
import { loadProgCustom } from '../../ear/progressions/settings';

/** One row of chips of a card. A card holds one or more groups (Sheet reading: pitch now, rhythm later). */
export interface GroupSpec {
  /** Small heading above the chips; omit for a card with a single group. */
  heading?: string;
  /** Progress-key prefix section ('intervals', 'sheet', 'sheet-rhythm'). */
  section: SectionId;
  levels: { levelId: string; label: string; title: string; key: ExerciseKey }[];
  /** Key of the custom chapter as last configured (for its stars), if any. */
  customKey?(): Promise<ExerciseKey | undefined>;
  /** Opens the custom chooser; it should navigate to the session itself when the user presses Start. */
  openCustom(): void;
}
export interface CardSpec { id: string; title: string; blurb: string; icon: () => SVGSVGElement; groups: GroupSpec[] }

export interface HomeOpts {
  /** Opens a session route like 'intervals/3' or 'sheet/custom'. */
  start(section: SectionId, levelId: string): void;
  onBack(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function earGroup(section: 'intervals' | 'chords', start: HomeOpts['start']): GroupSpec {
  return {
    section,
    levels: levelsFor(section).map((l) => {
      const n = l.id.slice(l.id.lastIndexOf('-') + 1);
      return { levelId: n, label: n, title: l.title, key: exerciseKey(l) };
    }),
    async customKey() {
      const ids = await loadCustomSelection(section);
      return ids && ids.length >= 2 ? exerciseKey(customLevel(section, ids)) : undefined;
    },
    openCustom() {
      void (async () => {
        const initial = (await loadCustomSelection(section)) ?? [];
        openCustomChooser({ section, items: itemsFor(section), initial, onStart: () => start(section, CUSTOM_ID) });
      })();
    },
  };
}

function progGroup(start: HomeOpts['start']): GroupSpec {
  return {
    section: 'progressions',
    levels: PROG_LEVELS.map((l) => ({ levelId: String(l.n), label: String(l.n), title: l.title, key: l.key })),
    async customKey() {
      const cfg = await loadProgCustom();
      return cfg.ids.length >= 2 ? customProgLevel(cfg).key : undefined;
    },
    openCustom() {
      void Promise.all([import('./progCustom'), loadProgCustom()]).then(([m, initial]) => {
        m.openProgCustom({ initial, onStart: () => start('progressions', CUSTOM_ID) });
      });
    },
  };
}

export function buildCards(o: HomeOpts): CardSpec[] {
  const sheetPitch: GroupSpec = {
    heading: 'Pitch',
    section: 'sheet',
    levels: SHEET_LEVELS.map((l) => ({ levelId: String(l.n), label: String(l.n), title: l.title, key: l.key })),
    async customKey() { return sheetCustomLevel(await loadCustomConfig()).key; },
    openCustom() {
      void import('../sheettrainer/customSheet').then(async (m) => {
        const { saveCustomConfig } = await import('../../sheettrainer/settings');
        void m.openSheetCustom((cfg) => { void saveCustomConfig(cfg).then(() => o.start('sheet', CUSTOM_ID)); });
      });
    },
  };
  const sheetRhythm: GroupSpec = {
    heading: 'Rhythm',
    section: 'sheet-rhythm',
    levels: RHYTHM_LEVELS.map((l) => ({ levelId: String(l.n), label: String(l.n), title: l.title, key: l.key })),
    async customKey() { return customRhythmLevel(await loadRhythmCustomConfig()).key; },
    openCustom() {
      void import('../sheettrainer/rhythmOptions').then((m) => {
        void m.openRhythmCustom((cfg) => { void saveRhythmCustomConfig(cfg).then(() => o.start('sheet-rhythm', CUSTOM_ID)); });
      });
    },
  };
  return [
    { id: 'intervals', title: SECTIONS[0].title, blurb: SECTIONS[0].blurb, icon: () => earIcon(30), groups: [earGroup('intervals', o.start)] },
    { id: 'chords', title: SECTIONS[1].title, blurb: SECTIONS[1].blurb, icon: () => earIcon(30), groups: [earGroup('chords', o.start)] },
    { id: 'progressions', title: 'Progressions', blurb: 'Name each chord by its function: I, IV, V, vi ...', icon: () => chordsIcon(30), groups: [progGroup(o.start)] },
    {
      id: 'sheet', title: SHEET_SECTION.title, blurb: SHEET_SECTION.blurb, icon: () => keysIcon(30),
      // RHYTHM PLUGS IN HERE: once the rhythm chapters exist, add a second group, e.g.
      //   { heading: 'Rhythm', section: 'sheet-rhythm', levels: RHYTHM_LEVELS.map(...), customKey, openCustom: openRhythmCustom }
      // (and give the first group `heading: 'Pitch'`). Its session starter goes into SESSION_STARTERS in trainingApp.ts.
      groups: [sheetPitch, sheetRhythm],
    },
  ];
}

const starsText = (n: number) => '★'.repeat(n);

function chipEl(label: string, stars: number, cls: string, aria: string, title: string): HTMLButtonElement {
  const b = el('button', `tr-chip${cls ? ' ' + cls : ''}`);
  b.type = 'button';
  b.dataset.stars = String(stars);
  b.setAttribute('aria-label', aria);
  b.title = title;
  const st = el('span', 'st');
  st.setAttribute('aria-hidden', 'true');
  const on = el('b', '', starsText(stars));
  st.append(on, document.createTextNode('☆'.repeat(3 - stars)));
  b.append(el('span', 'n', label), st);
  return b;
}

export function renderHome(root: HTMLElement, o: HomeOpts): () => void {
  let destroyed = false;
  const wrap = el('div', 'ear-root tr-root');
  const page = el('div', 'tr-home');
  const bar = el('div', 'tr-bar');
  const back = el('button', 'tr-back', '‹ Library');
  back.type = 'button'; back.dataset.act = 'library';
  back.onclick = o.onBack;
  const gear = el('button', 'tr-gear', '⚙');
  gear.type = 'button'; gear.dataset.act = 'options'; gear.setAttribute('aria-label', 'Training options');
  gear.onclick = () => void openEarOptions({ section: 'all' });
  bar.append(back, el('span', 'spacer'), gear);
  const head = el('div', 'tr-head');
  head.append(el('h1', 'ear-title', 'Training'), el('p', 'tr-lede', 'Short rounds. Pick any level, any time.'));
  page.append(bar, head);

  const cards = buildCards(o);
  const refreshers: (() => Promise<void>)[] = [];
  cards.forEach((card, i) => {
    const sec = el('section', 'ear-card tr-card appear');
    sec.dataset.card = card.id;
    sec.style.animationDelay = `${i * 70}ms`;
    const hd = el('div', 'tr-card-head');
    const ic = el('div', 'tr-card-icon');
    ic.append(card.icon());
    const tx = el('div');
    tx.append(el('h2', 'ear-subtitle tr-card-title', card.title), el('p', 'tr-blurb', card.blurb));
    hd.append(ic, tx);
    sec.append(hd);
    const last = el('p', 'tr-last');
    last.dataset.role = 'last';
    const groupRows = card.groups.map((g) => {
      if (g.heading) sec.append(el('div', 'tr-group-title', g.heading));
      const row = el('div', 'tr-chips');
      row.dataset.section = g.section;
      sec.append(row);
      return row;
    });
    sec.append(last);
    page.append(sec);

    const refresh = async () => {
      const all = await getAllSummaries();
      let latest: { g: GroupSpec; label: string; sum: ProgressSummary } | undefined;
      const rows: HTMLElement[][] = [];
      for (const [gi, g] of card.groups.entries()) {
        const nextKey = await suggestNext(g.section, g.levels.map((l) => l.key));
        const ck = await g.customKey?.().catch(() => undefined);
        const chips: HTMLElement[] = [];
        for (const l of g.levels) {
          const sum = all[l.key];
          const stars = sum?.stars ?? 0;
          const isNext = nextKey === l.key;
          const b = chipEl(l.label, stars, isNext ? 'next' : '', `Level ${l.label}, ${l.title}, ${stars} of 3 stars${isNext ? ', suggested next' : ''}`, `${l.title}${sum?.best ? ` · best ${sum.best.correct}/${sum.best.total}` : ''}`);
          b.dataset.section = g.section; b.dataset.level = l.levelId;
          b.onclick = () => o.start(g.section, l.levelId);
          chips.push(b);
          if (sum?.last && (!latest || sum.last.date > latest.sum.last!.date)) latest = { g, label: `Level ${l.label}`, sum };
        }
        const csum = ck ? all[ck] : undefined;
        const cb = chipEl('Custom', csum?.stars ?? 0, 'custom', `Custom chapter, ${csum?.stars ?? 0} of 3 stars`, 'Choose your own mix');
        cb.dataset.section = g.section; cb.dataset.level = CUSTOM_ID;
        cb.onclick = () => g.openCustom();
        chips.push(cb);
        if (csum?.last && (!latest || csum.last.date > latest.sum.last!.date)) latest = { g, label: 'Custom', sum: csum };
        rows[gi] = chips;
      }
      if (destroyed) return;
      rows.forEach((chips, gi) => groupRows[gi].replaceChildren(...chips));
      if (latest?.sum.last) {
        const { last: l, best, attempts } = latest.sum;
        last.replaceChildren(
          el('b', '', latest.label),
          document.createTextNode(` · Last ${l!.correct}/${l!.total}${best ? ` · best ${best.correct}/${best.total}` : ''} · ${attempts} ${attempts === 1 ? 'try' : 'tries'}`),
        );
      } else last.textContent = 'Not played yet. Level 1 is a good start.';
    };
    refreshers.push(refresh);
  });
  page.append(el('p', 'tr-legend', 'Stars: 1 at 60 %, 2 at 80 %, 3 for a perfect round. The amber dot suggests what to try next.'));
  wrap.append(page);
  root.replaceChildren(wrap);

  const refreshAll = () => { void Promise.all(refreshers.map((r) => r())); };
  refreshAll();
  window.addEventListener('ear-progress-changed', refreshAll);
  return () => {
    destroyed = true;
    window.removeEventListener('ear-progress-changed', refreshAll);
    document.querySelectorAll('.eo-scrim, .eo-sheet').forEach((n) => n.remove());
  };
}
