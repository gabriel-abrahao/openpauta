/** Small inline SVG icons shared by the library header (kept out of the lazy training chunk). */
const NS = 'http://www.w3.org/2000/svg';

function svgOf(paths: string[], size: number, stroke = 1.8): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', String(stroke));
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

/** An ear. */
export const earIcon = (size = 22): SVGSVGElement =>
  svgOf(['M6.5 10a5.5 5.5 0 0 1 11 0c0 2.6-1.6 3.7-2.7 5-1 1.2-.6 2.4-1.6 3.4-1.1 1.1-3 .9-3.7-.5', 'M9.8 10.2a2.2 2.2 0 0 1 4.4 0c0 1.1-.9 1.5-1.5 2.2'], size);

/** A few piano keys (sheet reading). */
export const keysIcon = (size = 22): SVGSVGElement =>
  svgOf(['M3 5h18v14H3z', 'M9 5v14M15 5v14', 'M7.2 5v8M13 5v8M16.8 5v8'], size, 1.6);

/** Three stacked chords on a staff line (chord progressions). */
export const chordsIcon = (size = 22): SVGSVGElement =>
  svgOf(['M3 20h18', 'M6.5 20V9.5', 'M6.5 15.5l3-1.5', 'M12 20V6', 'M12 12l3-1.5', 'M17.5 20V12', 'M17.5 16.5l3-1.2'], size, 1.7);
