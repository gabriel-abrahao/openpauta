/**
 * Anacrusis (pickup) repair for MusicXML.
 *
 * Optical music recognition (and some exporters) write a pickup as a first measure that only
 * contains the pickup notes, without marking it as a short bar. Renderers then draw and play the
 * notes at the START of a full-width bar. This pads such voices with rests BEFORE their notes so
 * the notes land at the end of the bar, like in the printed score.
 *
 * Pure and idempotent: a bar that is already full is left alone, so the function can be applied
 * at load time, on export and after OCR.
 *
 * Rules, per part, on its first measure only:
 *  - capacity = beats x 4 / beat-type x divisions (time signature in force; none -> no change);
 *  - a voice stream is a run of notes/forwards between <backup>s; a stream that starts at the
 *    beginning of the bar, contains at least one note and is shorter than the bar gets rests
 *    inserted before its first note (split into valid note types/dots);
 *  - any stream longer than the bar, or a padding that cannot be written as whole divisions:
 *    nothing is changed for that part;
 *  - <backup> elements after a padded stream are lengthened so voices stay aligned.
 *  - implicit="yes" measures (proper pickups from notation editors, often numbered 0) are left
 *    untouched: alphaTab 1.9 already treats them as a short anacrusis bar (masterBar.isAnacrusis,
 *    duration = the notes' length, next bar starts right after it), so padding would double the lead-in.
 */

export interface AnacrusisResult {
  xml: string;
  changed: boolean;
}

interface Segment {
  els: Element[];
  start: number;
  end: number;
  firstNote: Element | null;
  hasPitchedNote: boolean;
  divAtFirst: number;
}

const kids = (el: Element) => Array.from(el.children);
const child = (el: Element, tag: string) => kids(el).find((c) => c.tagName === tag);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;

/** Note types from long to short, in quarter notes. */
const TYPES: [string, number, boolean][] = [];
for (const [name, q] of [
  ['whole', 4],
  ['half', 2],
  ['quarter', 1],
  ['eighth', 0.5],
  ['16th', 0.25],
  ['32nd', 0.125],
  ['64th', 0.0625],
  ['128th', 0.03125],
] as [string, number][]) {
  TYPES.push([name, q * 1.5, true], [name, q, false]);
}

/** Split `units` (in divisions, where one quarter note = `div`) into rest values. */
function splitRests(units: number, div: number): { type: string; dot: boolean; dur: number }[] | null {
  const out: { type: string; dot: boolean; dur: number }[] = [];
  let left = units;
  while (left > 0) {
    // prefer undotted values; use a dotted one only when it fits and is the larger choice
    const pick = TYPES.find(([, q]) => Number.isInteger(q * div) && q * div <= left);
    if (!pick) return null;
    out.push({ type: pick[0], dot: pick[2], dur: pick[1] * div });
    left -= pick[1] * div;
  }
  return out;
}

function parseCapacityQuarters(time: Element): number | null {
  const beats = child(time, 'beats')?.textContent?.trim();
  const type = Number(child(time, 'beat-type')?.textContent?.trim());
  if (!beats || !type) return null;
  let total = 0;
  for (const b of beats.split('+')) {
    const n = Number(b.trim());
    if (!isFinite(n) || n <= 0) return null;
    total += n;
  }
  return (total * 4) / type;
}

function padMeasure(doc: Document, measure: Element): boolean {
  if (measure.getAttribute('implicit') === 'yes') return false; // a real, marked pickup: alphaTab handles it
  // ---- pass 1: scan (no mutation) ----
  let div = 0;
  let quarters: number | null = null;
  const divisionsSeen: number[] = [];
  for (const el of kids(measure)) {
    if (el.tagName !== 'attributes') continue;
    const d = Number(child(el, 'divisions')?.textContent);
    if (d > 0) divisionsSeen.push(d);
    const t = child(el, 'time');
    if (t && quarters === null) quarters = parseCapacityQuarters(t);
  }
  if (quarters === null || !divisionsSeen.length) return false;
  const D = divisionsSeen.reduce(lcm, 1);
  const cap = quarters * D;
  if (!Number.isInteger(cap)) return false;

  const segments: Segment[] = [];
  const backups: { el: Element; div: number; after: number }[] = []; // after = segment index it follows
  let seg: Segment = { els: [], start: 0, end: 0, firstNote: null, hasPitchedNote: false, divAtFirst: 0 };
  let pos = 0;
  for (const el of kids(measure)) {
    const tag = el.tagName;
    if (tag === 'attributes') {
      const d = Number(child(el, 'divisions')?.textContent);
      if (d > 0) div = d;
      seg.els.push(el);
    } else if (tag === 'backup') {
      seg.end = pos;
      segments.push(seg);
      const dur = Number(child(el, 'duration')?.textContent);
      if (!div || !(dur >= 0)) return false;
      backups.push({ el, div, after: segments.length - 1 });
      pos -= (dur * D) / div;
      if (pos < 0) return false;
      seg = { els: [], start: pos, end: pos, firstNote: null, hasPitchedNote: false, divAtFirst: 0 };
    } else if (tag === 'note' || tag === 'forward') {
      if (!div) return false;
      const isNote = tag === 'note';
      const grace = isNote && !!child(el, 'grace');
      const chord = isNote && !!child(el, 'chord');
      if (isNote && !seg.firstNote) {
        seg.firstNote = el;
        seg.divAtFirst = div;
      }
      if (isNote && !child(el, 'rest')) seg.hasPitchedNote = true;
      if (!grace && !chord) {
        const dur = Number(child(el, 'duration')?.textContent);
        if (!(dur >= 0)) return false;
        pos += (dur * D) / div;
      }
      seg.els.push(el);
    } else {
      seg.els.push(el);
    }
  }
  seg.end = pos;
  segments.push(seg);
  if (segments.some((s) => s.end > cap + 1e-9)) return false; // too long: bad input, leave it

  // ---- plan ----
  const pads = segments.map((s) => (s.hasPitchedNote && s.firstNote && s.start === 0 && s.end < cap ? cap - s.end : 0));
  if (!pads.some((p) => p > 0)) return false;
  const plans: ({ type: string; dot: boolean; dur: number }[] | null)[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (!pads[i]) {
      plans.push(null);
      continue;
    }
    const units = (pads[i] * segments[i].divAtFirst) / D;
    if (!Number.isInteger(units)) return false;
    const parts = splitRests(units, segments[i].divAtFirst);
    if (!parts) return false;
    plans.push(parts);
  }
  const newBackups: { el: Element; dur: number }[] = [];
  for (const b of backups) {
    if (!pads[b.after]) continue;
    const next = segments[b.after + 1];
    const dur = ((segments[b.after].end + pads[b.after] - next.start) * b.div) / D;
    if (!Number.isInteger(dur) || dur < 0) return false;
    newBackups.push({ el: b.el, dur });
  }

  // ---- pass 2: mutate ----
  segments.forEach((s, i) => {
    const parts = plans[i];
    if (!parts || !s.firstNote) return;
    const voice = child(s.firstNote, 'voice')?.textContent;
    const staff = child(s.firstNote, 'staff')?.textContent;
    for (const p of parts) {
      const note = doc.createElement('note');
      note.appendChild(doc.createElement('rest'));
      const mk = (tag: string, text?: string) => {
        const e = doc.createElement(tag);
        if (text !== undefined) e.textContent = text;
        note.appendChild(e);
      };
      mk('duration', String(p.dur));
      if (voice) mk('voice', voice);
      mk('type', p.type);
      if (p.dot) mk('dot');
      if (staff) mk('staff', staff);
      measure.insertBefore(note, s.firstNote);
    }
  });
  for (const b of newBackups) {
    const d = child(b.el, 'duration');
    if (d) d.textContent = String(b.dur);
  }
  return true;
}

export function padAnacrusis(xml: string): AnacrusisResult {
  const unchanged = { xml, changed: false };
  if (!/<measure[\s>]/.test(xml)) return unchanged;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch {
    return unchanged;
  }
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement?.tagName !== 'score-partwise') return unchanged;
  let changed = false;
  for (const part of Array.from(doc.documentElement.children).filter((c) => c.tagName === 'part')) {
    const measure = kids(part).find((c) => c.tagName === 'measure');
    if (measure && padMeasure(doc, measure)) changed = true;
  }
  if (!changed) return unchanged;
  const out = new XMLSerializer().serializeToString(doc);
  return { xml: /^\s*<\?xml/.test(out) ? out : `<?xml version="1.0" encoding="UTF-8"?>\n${out}`, changed: true };
}
