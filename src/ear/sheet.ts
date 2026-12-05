/**
 * Ear trainer sheet: a treble staff that waits (clear) and then shows what was played (reveal), drawn with alphaTab's
 * SVG renderer (no player, no cursor). Note names are HTML under the notes, the caption sits beneath in serif italic.
 * The host has a fixed height and the staff is pinned to the same y after every render, so nothing jumps.
 */
import * as alphaTab from '@coderline/alphatab';
import type { EarSheet, EarSheetFactory, Question } from './types';
import { BLANK_SHEET_TEX, buildSheetTex, noteName } from './alphaTex';
import './ear-sheet.css';

const INK = '#2B2A33';

/** Layout (px, CSS): the staff top line is pinned at STAFF_TOP; AREA is the height of the notation area. */
const AREA = 150;
const STAFF_TOP = 44;
const NAME_GAP = 19;       // staff bottom -> name baseline row (when no ledger lines are below)
const MIN_SCALE = 0.7;

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export const createEarSheet: EarSheetFactory = (host: HTMLElement): EarSheet => {
  host.classList.add('ear-sheet');
  host.style.setProperty('--ear-area', `${AREA}px`);
  const surface = document.createElement('div');
  surface.className = 'ear-sheet-surface';
  const names = document.createElement('div');
  names.className = 'ear-sheet-names';
  names.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('div');
  caption.className = 'ear-sheet-caption';
  caption.setAttribute('aria-live', 'polite');
  host.replaceChildren(surface, names, caption);

  let destroyed = false;
  let api: alphaTab.AlphaTabApi | null = null;
  let state: { q: Question | null; tex: string; faint: boolean } = { q: null, tex: BLANK_SHEET_TEX, faint: true };
  let scale = 0;          // current alphaTab scale (shrinks until the sheet fits)
  let fitTries = 0;
  let gen = 0;            // render generation: ignores late events of superseded renders
  let appliedScale = 0;

  const baseScale = (): number => Math.max(1.1, Math.min(1.7, (host.clientWidth || 340) / 277));

  function makeApi(): alphaTab.AlphaTabApi {
    const a = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: new URL('font/', document.baseURI).href, useWorkers: false, includeNoteBounds: true },
      display: {
        layoutMode: alphaTab.LayoutMode.Page,
        scale,
        staveProfile: alphaTab.StaveProfile.Score,
        padding: [4, 4, 4, 4],
        justifyLastSystem: true,
        resources: {
          mainGlyphColor: INK,
          secondaryGlyphColor: INK,
          staffLineColor: 'rgba(43,42,51,0.55)',
          barSeparatorColor: 'rgba(43,42,51,0.55)',
          scoreInfoColor: INK,
        },
      },
      player: { playerMode: alphaTab.PlayerMode.Disabled },
    } as unknown as alphaTab.json.SettingsJson);
    appliedScale = scale;
    const els = a.settings.notation.elements;
    for (const el of [alphaTab.NotationElement.EffectTempo, alphaTab.NotationElement.EffectDynamics, alphaTab.NotationElement.TrackNames]) els.set(el, false);
    a.postRenderFinished.on(() => whenSvg(gen, 0));
    a.error.on((e) => console.error('ear sheet', e));
    return a;
  }

  /** alphaTab inserts the svg slightly after postRenderFinished: wait (a few frames) until it is in the DOM. */
  function whenSvg(id: number, tries: number): void {
    if (destroyed || id !== gen) return;
    if (surface.querySelector('svg')) afterRender();
    else if (tries < 120) requestAnimationFrame(() => whenSvg(id, tries + 1));
  }

  /** Parse our alphaTex, hide what a bare ear-training staff must not show (time signature, bar number), render. */
  function render(): void {
    if (destroyed) return;
    gen++;
    surface.style.transform = '';
    if (!api) api = makeApi();
    if (Math.abs(scale - appliedScale) > 1e-6) {
      api.settings.display.scale = scale;
      api.updateSettings();
      appliedScale = scale;
      gen++;
    }
    const imp = new alphaTab.importer.AlphaTexImporter();
    imp.initFromString(state.tex, api.settings);
    const score = imp.readScore();
    for (const staff of score.tracks[0].staves) {
      staff.scoreConfig = { timeSignature: { isVisible: false }, barNumber: alphaTab.model.BarNumberDisplay.Hide } as never;
      if (state.faint) {
        for (const bar of staff.bars) {
          for (const beat of bar.voices[0].beats) {
            const st = new alphaTab.model.BeatStyle();
            st.colors.set(alphaTab.model.BeatSubElement.StandardNotationRests, alphaTab.model.Color.fromJson('rgba(43,42,51,0.28)') as alphaTab.model.Color);
            beat.style = st;
          }
        }
      }
    }
    api.renderScore(score, [0]);
  }

  /** Staff-line rects (full-width, thin) of the svg, top to bottom. */
  function staffLines(svg: SVGSVGElement): SVGRectElement[] {
    const rects = [...svg.querySelectorAll<SVGRectElement>(':scope > rect')].filter((r) => r.getAttribute('fill')?.startsWith('rgba') && Number(r.getAttribute('height')) < 3 && Number(r.getAttribute('width')) > 60);
    return rects.sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')));
  }

  /** Ink extents of the notes (svg units): note centres +/- half a space, plus stems and ledger lines. */
  function noteExtents(svg: SVGSVGElement, space: number): { minY: number; maxY: number } {
    let minY = Infinity;
    let maxY = -Infinity;
    svg.querySelectorAll<SVGGElement>(':scope > g[class*="b"] > g').forEach((g) => {
      const m = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(g.getAttribute('transform') ?? '');
      if (!m) return;
      const y = Number(m[2]);
      const txt = g.textContent ?? '';
      if (/[\uE0A0-\uE0AF]/.test(txt)) { minY = Math.min(minY, y - space / 2); maxY = Math.max(maxY, y + space / 2); }
      else { minY = Math.min(minY, y - space); maxY = Math.max(maxY, y + space); } // accidentals
    });
    svg.querySelectorAll<SVGRectElement>(':scope > rect').forEach((r) => {
      if (r.getAttribute('fill')?.startsWith('rgba')) return;
      const y = Number(r.getAttribute('y'));
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y + Number(r.getAttribute('height')));
    });
    return { minY, maxY };
  }

  function afterRender(): void {
    const svg = surface.querySelector('svg') as SVGSVGElement | null;
    if (!svg || destroyed) return;
    const lines = staffLines(svg);
    if (lines.length < 5) return;
    const y0 = Number(lines[0].getAttribute('y'));
    const last = lines[lines.length - 1];
    const y1 = Number(last.getAttribute('y')) + Number(last.getAttribute('height'));
    const staffH = y1 - y0;
    const space = staffH / 4;
    const { minY, maxY } = state.q ? noteExtents(svg, space) : { minY: y0, maxY: y1 };
    const above = Math.max(0, y0 - minY);
    const below = Math.max(0, maxY - y1);
    const systems = api?.boundsLookup?.staffSystems.length ?? 1;
    const availAbove = STAFF_TOP - 3;
    const availBelow = AREA - STAFF_TOP - staffH - 24; // room for the name row under the lowest ink
    const wraps = systems > 1;
    const tooTall = above > availAbove || below > availBelow;
    if ((wraps || tooTall) && fitTries < 5 && scale > MIN_SCALE) {
      let f = 0.88;
      if (tooTall && !wraps) f = Math.max(0.6, Math.min(availAbove / Math.max(above, 1), availBelow / Math.max(below, 1)) * 0.97);
      fitTries++;
      scale = Math.max(MIN_SCALE, scale * f);
      render();
      return;
    }
    // Pin the staff: move the whole surface so the top line sits at STAFF_TOP (measured untransformed).
    const hostBox = host.getBoundingClientRect();
    const svgTop = svg.getBoundingClientRect().top - hostBox.top;
    const dy = STAFF_TOP - (svgTop + y0);
    surface.style.transform = `translateY(${dy}px)`;
    placeNames(svg, svgTop + dy + Math.max(y1, maxY), hostBox);
    animateIn(svg);
    host.dispatchEvent(new CustomEvent('ear-sheet-rendered', { detail: { scale, systems, above, below } }));
  }

  /** Noteheads of the rendered svg: one entry per beat group `g.bN` with its heads. */
  function beatGroups(svg: SVGSVGElement): { el: SVGGElement; idx: number; heads: DOMRect[] }[] {
    const out: { el: SVGGElement; idx: number; heads: DOMRect[] }[] = [];
    svg.querySelectorAll<SVGGElement>(':scope > g').forEach((g) => {
      const m = /(?:^|\s)b(\d+)(?:\s|$)/.exec(g.getAttribute('class') ?? '');
      if (!m) return;
      const heads = [...g.querySelectorAll('text')].filter((t) => /[-]/.test(t.textContent ?? '')).map((t) => t.getBoundingClientRect());
      out.push({ el: g, idx: Number(m[1]), heads });
    });
    return out.sort((a, b) => a.idx - b.idx);
  }

  function placeNames(svg: SVGSVGElement, lowestY: number, hostBox: DOMRect): void {
    names.replaceChildren();
    const q = state.q;
    if (!q) return;
    const groups = beatGroups(svg);
    const perBeat: { x: number; bottom: number; label: string }[] = [];
    // Map beats to notes in order: one note per beat except chords (one beat, all notes).
    const chordBeats = q.style === 'together' || q.style === 'block' ? [0] : q.style === 'arpeggio+block' ? [q.notes.length] : [];
    let ni = 0;
    groups.forEach((g, gi) => {
      if (!g.heads.length) return;
      const x = (Math.min(...g.heads.map((r) => r.left)) + Math.max(...g.heads.map((r) => r.right))) / 2 - hostBox.left;
      const bottom = lowestY;
      const isChord = chordBeats.includes(gi);
      if (isChord) {
        if (q.style !== 'arpeggio+block') perBeat.push({ x, bottom, label: q.notes.map(noteName).join('  ') });
        ni = q.notes.length;
      } else if (ni < q.notes.length) {
        perBeat.push({ x, bottom, label: noteName(q.notes[ni++]) });
      }
    });
    const baseY = Math.min(lowestY + NAME_GAP - 8, AREA - 16);
    const motion = !reducedMotion();
    perBeat.forEach((p, i) => {
      const s = document.createElement('span');
      s.className = 'ear-sheet-name';
      s.textContent = p.label;
      s.style.left = `${p.x}px`;
      s.style.top = `${baseY}px`;
      if (motion) s.style.animationDelay = `${i * 90 + 120}ms`;
      else s.classList.add('still');
      names.appendChild(s);
    });
    // Keep labels inside the host (long chord labels near the edge).
    names.querySelectorAll<HTMLElement>('.ear-sheet-name').forEach((s) => {
      const r = s.getBoundingClientRect();
      const over = hostBox.left + 4 - r.left;
      const overR = r.right - (hostBox.right - 4);
      if (over > 0) s.style.left = `${parseFloat(s.style.left) + over}px`;
      else if (overR > 0) s.style.left = `${parseFloat(s.style.left) - overR}px`;
    });
  }

  /** Soft entrance: every notehead group scales/fades in, stems and accidentals fade with their beat. */
  function animateIn(svg: SVGSVGElement): void {
    if (!state.q || reducedMotion()) return;
    const groups = beatGroups(svg);
    if (!groups.length) return;
    groups.forEach((g, i) => {
      g.el.classList.add('ear-pop');
      g.el.style.animationDelay = `${i * 90}ms`;
    });
    // Stems, beams and ledger lines: ink-filled rects belong to the nearest beat by x.
    const xs = groups.map((g) => {
      const hs = g.heads.length ? g.heads : [g.el.getBoundingClientRect()];
      return (Math.min(...hs.map((r) => r.left)) + Math.max(...hs.map((r) => r.right))) / 2;
    });
    svg.querySelectorAll<SVGElement>(':scope > rect, :scope > path').forEach((el) => {
      const fill = el.getAttribute('fill') ?? '';
      if (fill.startsWith('rgba')) return; // staff lines, bar lines
      const r = el.getBoundingClientRect();
      const cx = (r.left + r.right) / 2;
      let best = 0;
      xs.forEach((x, i) => { if (Math.abs(x - cx) < Math.abs(xs[best] - cx)) best = i; });
      el.classList.add('ear-fade');
      (el as unknown as HTMLElement).style.animationDelay = `${best * 90}ms`;
    });
  }

  function show(q: Question | null, tex: string, faint: boolean, cap: string): void {
    state = { q, tex, faint };
    caption.textContent = cap;
    names.replaceChildren();
    scale = baseScale();
    fitTries = 0;
    render();
  }

  return {
    clear() {
      show(null, BLANK_SHEET_TEX, true, '');
    },
    reveal(q, cap) {
      show(q, buildSheetTex(q).tex, false, cap);
    },
    destroy() {
      destroyed = true;
      api?.destroy();
      api = null;
      host.classList.remove('ear-sheet');
      host.style.removeProperty('--ear-area');
      host.replaceChildren();
    },
  };
};
