/**
 * Progression sheet: a treble staff that waits (clear) and then shows the whole progression (reveal): one quarter-note chord
 * per slot, the chord symbol above each chord and the Roman numeral below it (HTML overlays aligned to the noteheads),
 * the caption (key, relative-key note) beneath. Drawn with alphaTab's SVG renderer, like src/ear/sheet.ts (same fit logic).
 */
import * as alphaTab from '@coderline/alphatab';
import { BLANK_PROG_SHEET_TEX, buildProgSheet } from './alphaTex';
import type { ProgQuestion } from './types';
import './sheet.css';

const INK = '#2B2A33';
const AREA = 156;
const STAFF_TOP = 54;
const NUM_Y = 112;           // top of the numeral row
const MIN_SCALE = 0.62;

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export interface ProgSheet {
  clear(): void;
  /** `numeralHtml[i]` is the HTML of the numeral under chord i. */
  reveal(q: ProgQuestion, caption: string, numeralHtml: string[]): void;
  destroy(): void;
}

export function createProgSheet(host: HTMLElement): ProgSheet {
  host.classList.add('ear-sheet', 'prog-sheet');
  host.style.setProperty('--ear-area', `${AREA}px`);
  const surface = document.createElement('div');
  surface.className = 'ear-sheet-surface';
  const syms = document.createElement('div');
  syms.className = 'prog-syms';
  syms.setAttribute('aria-hidden', 'true');
  const nums = document.createElement('div');
  nums.className = 'prog-nums';
  nums.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('div');
  caption.className = 'prog-caption';
  caption.setAttribute('aria-live', 'polite');
  host.replaceChildren(surface, syms, nums, caption);

  let destroyed = false;
  let api: alphaTab.AlphaTabApi | null = null;
  let state: { q: ProgQuestion | null; tex: string; nums: string[] } = { q: null, tex: BLANK_PROG_SHEET_TEX, nums: [] };
  let scale = 0;
  let fitTries = 0;
  let gen = 0;
  let appliedScale = 0;

  const baseScale = (): number => Math.max(0.9, Math.min(1.35, (host.clientWidth || 340) / 270));

  function makeApi(): alphaTab.AlphaTabApi {
    const a = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: new URL('font/', document.baseURI).href, useWorkers: false, includeNoteBounds: true },
      display: {
        layoutMode: alphaTab.LayoutMode.Page, scale, staveProfile: alphaTab.StaveProfile.Score, padding: [4, 4, 4, 4], justifyLastSystem: true,
        resources: { mainGlyphColor: INK, secondaryGlyphColor: INK, staffLineColor: 'rgba(43,42,51,0.55)', barSeparatorColor: 'rgba(43,42,51,0.55)', scoreInfoColor: INK },
      },
      player: { playerMode: alphaTab.PlayerMode.Disabled },
    } as unknown as alphaTab.json.SettingsJson);
    appliedScale = scale;
    const els = a.settings.notation.elements;
    for (const el of [alphaTab.NotationElement.EffectTempo, alphaTab.NotationElement.EffectDynamics, alphaTab.NotationElement.TrackNames]) els.set(el, false);
    a.postRenderFinished.on(() => whenSvg(gen, 0));
    a.error.on((e) => console.error('prog sheet', e));
    return a;
  }

  function whenSvg(id: number, tries: number): void {
    if (destroyed || id !== gen) return;
    if (surface.querySelector('svg')) afterRender();
    else if (tries < 120) requestAnimationFrame(() => whenSvg(id, tries + 1));
  }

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
      if (!state.q) {
        for (const bar of staff.bars) for (const beat of bar.voices[0].beats) {
          const st = new alphaTab.model.BeatStyle();
          st.colors.set(alphaTab.model.BeatSubElement.StandardNotationRests, alphaTab.model.Color.fromJson('rgba(43,42,51,0.28)') as alphaTab.model.Color);
          beat.style = st;
        }
      }
    }
    api.renderScore(score, [0]);
  }

  function staffLines(svg: SVGSVGElement): SVGRectElement[] {
    const rects = [...svg.querySelectorAll<SVGRectElement>(':scope > rect')].filter((r) => r.getAttribute('fill')?.startsWith('rgba') && Number(r.getAttribute('height')) < 3 && Number(r.getAttribute('width')) > 60);
    return rects.sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y')));
  }

  function noteExtents(svg: SVGSVGElement, space: number): { minY: number; maxY: number } {
    let minY = Infinity, maxY = -Infinity;
    svg.querySelectorAll<SVGGElement>(':scope > g[class*="b"] > g').forEach((g) => {
      const m = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(g.getAttribute('transform') ?? '');
      if (!m) return;
      const y = Number(m[2]);
      if (/[-]/.test(g.textContent ?? '')) { minY = Math.min(minY, y - space / 2); maxY = Math.max(maxY, y + space / 2); }
      else { minY = Math.min(minY, y - space); maxY = Math.max(maxY, y + space); }
    });
    svg.querySelectorAll<SVGRectElement>(':scope > rect').forEach((r) => {
      if (r.getAttribute('fill')?.startsWith('rgba')) return;
      const y = Number(r.getAttribute('y'));
      minY = Math.min(minY, y); maxY = Math.max(maxY, y + Number(r.getAttribute('height')));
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
    const availAbove = STAFF_TOP - 20;
    const availBelow = NUM_Y - 4 - STAFF_TOP - staffH;
    const wraps = systems > 1;
    const tooTall = above > availAbove || below > availBelow;
    if ((wraps || tooTall) && fitTries < 6 && scale > MIN_SCALE) {
      let f = 0.9;
      if (tooTall && !wraps) f = Math.max(0.6, Math.min(availAbove / Math.max(above, 1), availBelow / Math.max(below, 1)) * 0.97);
      fitTries++;
      scale = Math.max(MIN_SCALE, scale * f);
      render();
      return;
    }
    const hostBox = host.getBoundingClientRect();
    const svgTop = svg.getBoundingClientRect().top - hostBox.top;
    const dy = STAFF_TOP - (svgTop + y0);
    surface.style.transform = `translateY(${dy}px)`;
    placeLabels(svg, hostBox);
    animateIn(svg);
    host.dispatchEvent(new CustomEvent('ear-sheet-rendered', { detail: { scale, systems, above, below } }));
  }

  interface Group { el: SVGGElement; idx: number; x: number; heads: DOMRect[] }
  function beatGroups(svg: SVGSVGElement, hostBox: DOMRect): Group[] {
    const out: Group[] = [];
    svg.querySelectorAll<SVGGElement>(':scope > g').forEach((g) => {
      const m = /(?:^|\s)b(\d+)(?:\s|$)/.exec(g.getAttribute('class') ?? '');
      if (!m) return;
      const heads = [...g.querySelectorAll('text')].filter((t) => /[-]/.test(t.textContent ?? '')).map((t) => t.getBoundingClientRect());
      if (!heads.length) return;
      const x = (Math.min(...heads.map((r) => r.left)) + Math.max(...heads.map((r) => r.right))) / 2 - hostBox.left;
      out.push({ el: g, idx: Number(m[1]), x, heads });
    });
    return out.sort((a, b) => a.x - b.x);
  }

  function placeLabels(svg: SVGSVGElement, hostBox: DOMRect): void {
    syms.replaceChildren();
    nums.replaceChildren();
    const q = state.q;
    if (!q) return;
    const groups = beatGroups(svg, hostBox);
    const motion = !reducedMotion();
    const w = hostBox.width;
    groups.forEach((g, i) => {
      const c = q.chords[i];
      if (!c) return;
      const mk = (cls: string, top: number): HTMLElement => {
        const s = document.createElement('span');
        s.className = `${cls}${motion ? '' : ' still'}`;
        s.style.top = `${top}px`;
        if (motion) s.style.animationDelay = `${i * 90 + 140}ms`;
        return s;
      };
      const a = mk('prog-sym', 6);
      a.textContent = c.symbol;
      const b = mk('prog-num', NUM_Y);
      b.innerHTML = state.nums[i] ?? '';
      b.dataset.i = String(i);
      for (const [el, host2] of [[a, syms], [b, nums]] as const) {
        el.style.left = `${Math.min(w - 4, Math.max(4, g.x))}px`;
        host2.append(el);
      }
    });
    // keep wide labels inside the host
    for (const el of [...syms.children, ...nums.children] as HTMLElement[]) {
      const r = el.getBoundingClientRect();
      const over = hostBox.left + 2 - r.left;
      const overR = r.right - (hostBox.right - 2);
      if (over > 0) el.style.left = `${parseFloat(el.style.left) + over}px`;
      else if (overR > 0) el.style.left = `${parseFloat(el.style.left) - overR}px`;
    }
  }

  function animateIn(svg: SVGSVGElement): void {
    if (!state.q || reducedMotion()) return;
    const groups = beatGroups(svg, host.getBoundingClientRect());
    groups.forEach((g, i) => { g.el.classList.add('ear-pop'); g.el.style.animationDelay = `${i * 90}ms`; });
    const xs = groups.map((g) => g.x + host.getBoundingClientRect().left);
    svg.querySelectorAll<SVGElement>(':scope > rect, :scope > path').forEach((el) => {
      if ((el.getAttribute('fill') ?? '').startsWith('rgba')) return;
      const r = el.getBoundingClientRect();
      const cx = (r.left + r.right) / 2;
      let best = 0;
      xs.forEach((x, i) => { if (Math.abs(x - cx) < Math.abs(xs[best] - cx)) best = i; });
      el.classList.add('ear-fade');
      (el as unknown as HTMLElement).style.animationDelay = `${best * 90}ms`;
    });
  }

  function show(q: ProgQuestion | null, tex: string, cap: string, n: string[]): void {
    state = { q, tex, nums: n };
    caption.textContent = cap;
    syms.replaceChildren();
    nums.replaceChildren();
    scale = baseScale();
    fitTries = 0;
    render();
  }

  return {
    clear() { show(null, BLANK_PROG_SHEET_TEX, '', []); },
    reveal(q, cap, n) { show(q, buildProgSheet(q).tex, cap, n); },
    destroy() {
      destroyed = true;
      api?.destroy();
      api = null;
      host.classList.remove('ear-sheet', 'prog-sheet');
      host.style.removeProperty('--ear-area');
      host.replaceChildren();
    },
  };
}
