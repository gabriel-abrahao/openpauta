/**
 * Split one MusicXML part into several parts, so that every singer gets a track of their own.
 *
 * Modes:
 *  - 'staves': a multi-staff part (e.g. two bracketed vocal staves) → one part per staff;
 *  - 'voices': a staff with several <voice>s (e.g. SA: stems up / stems down) → one part per voice;
 *  - 'chords': a staff written in two-note chords → upper part (top notes) + lower part (bottom notes);
 *    single notes (unisons) go to both.
 *
 * Each new part is rebuilt from the note onsets (MusicXML interleaves staves/voices with
 * <backup>/<forward>), gaps are filled with rests, and measures without notes get a
 * whole-measure rest. Lyrics stay with their notes.
 */

export type SplitMode = 'staves' | 'voices' | 'chords';

export interface PartInfo {
  id: string;
  name: string;
  staves: number;
  /** clef sign per staff ("G", "F", "C", "percussion"…) */
  clefs: string[];
  /** distinct voice numbers per staff (index = staff - 1) */
  voices: string[][];
  /** share of note onsets (per staff) that are chords */
  chordShare: number[];
  notes: number;
}

export interface SplitOption {
  mode: SplitMode;
  /** staff number (1-based) for 'voices' / 'chords' */
  staff?: number;
  label: string;
  /** shown with the option, e.g. for piano grand staves */
  warning?: string;
  /** number of resulting tracks */
  parts: number;
}

const childEls = (el: Element, tag?: string) => [...el.children].filter((c) => !tag || c.tagName === tag);
const first = (el: Element, tag: string) => childEls(el, tag)[0] as Element | undefined;
const text = (el: Element | undefined, tag: string) => (el ? first(el, tag)?.textContent?.trim() ?? '' : '');
const num = (el: Element | undefined, tag: string, dflt = 0) => {
  const t = text(el, tag);
  const n = Number(t);
  return t && isFinite(n) ? n : dflt;
};

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Could not read the MusicXML');
  if (!doc.querySelector('score-partwise')) throw new Error('Only part-wise MusicXML can be split');
  return doc;
}

const partName = (doc: Document, id: string) =>
  [...doc.querySelectorAll('part-list > score-part')].find((sp) => sp.getAttribute('id') === id)?.querySelector('part-name')?.textContent?.trim() ?? id;

/** Per-part facts used to decide which split options make sense. */
export function analyzeParts(xml: string): PartInfo[] {
  const doc = parseXml(xml);
  return [...doc.querySelectorAll('score-partwise > part')].map((part) => {
    const id = part.getAttribute('id') ?? '';
    let staves = 1;
    const clefs: string[] = [];
    const voices: Set<string>[] = [];
    const onsets: number[] = [];
    const chords: number[] = [];
    let notes = 0;
    for (const m of childEls(part, 'measure')) {
      for (const a of childEls(m, 'attributes')) {
        if (first(a, 'staves')) staves = Math.max(staves, num(a, 'staves', 1));
        for (const c of childEls(a, 'clef')) {
          const n = Number(c.getAttribute('number') ?? 1);
          if (!clefs[n - 1]) clefs[n - 1] = text(c, 'sign');
        }
      }
      for (const n of childEls(m, 'note')) {
        if (first(n, 'rest')) continue;
        const s = num(n, 'staff', 1) - 1;
        (voices[s] ??= new Set()).add(text(n, 'voice') || '1');
        notes++;
        if (first(n, 'chord')) chords[s] = (chords[s] ?? 0) + 1;
        else onsets[s] = (onsets[s] ?? 0) + 1;
      }
    }
    const st = Math.max(staves, voices.length, clefs.length);
    return {
      id,
      name: partName(doc, id),
      staves: st,
      clefs: Array.from({ length: st }, (_, i) => clefs[i] ?? 'G'),
      voices: Array.from({ length: st }, (_, i) => [...(voices[i] ?? [])].sort((a, b) => Number(a) - Number(b))),
      chordShare: Array.from({ length: st }, (_, i) => (onsets[i] ? (chords[i] ?? 0) / onsets[i] : 0)),
      notes,
    };
  });
}

/** Which splits are offered for a part. */
export function splitOptions(p: PartInfo): SplitOption[] {
  const out: SplitOption[] = [];
  if (p.staves > 1) {
    const grand = p.clefs[0] === 'G' && p.clefs[p.clefs.length - 1] === 'F';
    out.push({
      mode: 'staves',
      parts: p.staves,
      label: `Split ${p.staves} staves into ${p.staves} tracks`,
      warning: grand ? 'This looks like a piano (treble + bass staff). Splitting it gives right and left hand separately.' : undefined,
    });
  }
  for (let s = 1; s <= p.staves; s++) {
    const where = p.staves > 1 ? ` (staff ${s})` : '';
    if ((p.voices[s - 1]?.length ?? 0) > 1)
      out.push({ mode: 'voices', staff: s, parts: p.voices[s - 1].length, label: `Split voices${where}: stems up / stems down → ${p.voices[s - 1].length} tracks` });
    if ((p.chordShare[s - 1] ?? 0) > 0.2)
      out.push({ mode: 'chords', staff: s, parts: 2, label: `Split chords${where}: top notes / bottom notes → 2 tracks` });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

interface Ev {
  el: Element;
  onset: number;
  kind: 'note' | 'other';
  staff: number;
  voice: string;
  dur: number; // notes: duration (0 for chord members / grace)
  chord: boolean;
  rest: boolean;
  midi: number;
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midiOf(n: Element): number {
  const p = first(n, 'pitch');
  if (!p) return -1;
  return (num(p, 'octave', 4) + 1) * 12 + (STEP[text(p, 'step')] ?? 0) + num(p, 'alter', 0);
}

/** Timeline of one measure: every child with its onset (in divisions). */
function events(m: Element): Ev[] {
  const out: Ev[] = [];
  let t = 0;
  let lastOnset = 0;
  for (const el of childEls(m)) {
    if (el.tagName === 'note') {
      const chord = !!first(el, 'chord');
      const grace = !!first(el, 'grace');
      const onset = chord ? lastOnset : t;
      const dur = grace ? 0 : num(el, 'duration', 0);
      out.push({
        el,
        onset,
        kind: 'note',
        staff: num(el, 'staff', 1),
        voice: text(el, 'voice') || '1',
        dur: chord ? 0 : dur,
        chord,
        rest: !!first(el, 'rest'),
        midi: midiOf(el),
      });
      if (!chord) {
        lastOnset = t;
        if (!grace) t += dur;
      }
      // a chord note doesn't move the cursor; its onset is the previous note's onset
      if (!chord && grace) lastOnset = t;
    } else if (el.tagName === 'backup') {
      t = Math.max(0, t - num(el, 'duration', 0));
    } else if (el.tagName === 'forward') {
      t += num(el, 'duration', 0);
    } else {
      out.push({ el, onset: t, kind: 'other', staff: num(el, 'staff', 0), voice: '', dur: 0, chord: false, rest: false, midi: -1 });
    }
  }
  return out;
}

const TYPES: [number, string, boolean][] = [
  [16, 'whole', false],
  [12, 'half', true],
  [8, 'half', false],
  [6, 'quarter', true],
  [4, 'quarter', false],
  [3, 'eighth', true],
  [2, 'eighth', false],
  [1.5, '16th', true],
  [1, '16th', false],
  [0.5, '32nd', false],
];

/** Filler for a gap: rests with a representable type (largest first), else a <forward>. */
function gapFill(doc: Document, divisions: number, dur: number, voice: string, visible: boolean): Element[] {
  const out: Element[] = [];
  let left = dur;
  const sixteenth = divisions / 4;
  if (visible && sixteenth > 0) {
    for (const [units, type, dotted] of TYPES) {
      const d = units * sixteenth;
      if (!Number.isInteger(d) || d <= 0) continue;
      while (left >= d) {
        const n = doc.createElement('note');
        n.appendChild(doc.createElement('rest'));
        const du = doc.createElement('duration');
        du.textContent = String(d);
        const v = doc.createElement('voice');
        v.textContent = voice;
        const ty = doc.createElement('type');
        ty.textContent = type;
        n.append(du, v, ty);
        if (dotted) n.appendChild(doc.createElement('dot'));
        out.push(n);
        left -= d;
      }
    }
  }
  if (left > 0) {
    const f = doc.createElement('forward');
    const du = doc.createElement('duration');
    du.textContent = String(left);
    const v = doc.createElement('voice');
    v.textContent = voice;
    f.append(du, v);
    out.push(f);
  }
  return out;
}

function wholeRest(doc: Document, dur: number): Element {
  const n = doc.createElement('note');
  const r = doc.createElement('rest');
  r.setAttribute('measure', 'yes');
  n.appendChild(r);
  const du = doc.createElement('duration');
  du.textContent = String(dur);
  const v = doc.createElement('voice');
  v.textContent = '1';
  n.append(du, v);
  return n;
}

/** <attributes> for a single-staff part that takes staff `staff` of the original. */
function attributesFor(doc: Document, a: Element, staff: number): Element | null {
  const out = doc.createElement('attributes');
  for (const c of childEls(a)) {
    const tag = c.tagName;
    if (tag === 'staves' || tag === 'part-symbol' || tag === 'staff-details' && Number(c.getAttribute('number') ?? staff) !== staff) continue;
    const n = c.getAttribute('number');
    if ((tag === 'clef' || tag === 'key' || tag === 'transpose' || tag === 'staff-details') && n && Number(n) !== staff) continue;
    const copy = c.cloneNode(true) as Element;
    if (tag === 'clef' || tag === 'key' || tag === 'staff-details') copy.removeAttribute('number');
    out.appendChild(copy);
  }
  return out.children.length ? out : null;
}

interface Target {
  /** which original notes this new part takes */
  take: (e: Ev, group: Ev[]) => boolean;
  staff: number;
  name: string;
}

function noteCopy(e: Ev, asChord: boolean): Element {
  const n = e.el.cloneNode(true) as Element;
  first(n, 'staff')?.remove();
  const c = first(n, 'chord');
  if (asChord && !c) {
    const grace = first(n, 'grace'); // <chord/> comes right after <grace/> (if any), before the pitch
    n.insertBefore(n.ownerDocument.createElement('chord'), grace ? grace.nextSibling : n.firstChild);
  }
  if (!asChord && c) c.remove();
  return n;
}

/** Build the measures of one target part. */
function buildPart(doc: Document, srcPart: Element, newId: string, target: Target, mode: SplitMode, isFirstTarget: boolean): Element {
  const part = doc.createElement('part');
  part.setAttribute('id', newId);
  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  for (const m of childEls(srcPart, 'measure')) {
    const evs = events(m);
    for (const e of evs)
      if (e.kind === 'other' && e.el.tagName === 'attributes') {
        if (first(e.el, 'divisions')) divisions = num(e.el, 'divisions', divisions);
        const time = first(e.el, 'time');
        if (time) {
          beats = Number(text(time, 'beats').split('+').reduce((s, x) => s + Number(x), 0)) || beats;
          beatType = num(time, 'beat-type', beatType);
        }
      }
    const measureDur = Math.round((beats * 4 * divisions) / beatType);
    const out = doc.createElement('measure');
    for (const at of m.getAttributeNames()) if (at !== 'width') out.setAttribute(at, m.getAttribute(at)!);

    // Notes of this target, grouped (chord groups = same voice + onset)
    const notes = evs.filter((e) => e.kind === 'note');
    const groups = new Map<string, Ev[]>();
    for (const e of notes) {
      const k = `${e.staff}|${e.voice}|${e.onset}`;
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
    }
    const mine: Ev[] = [];
    for (const g of groups.values()) for (const e of g) if (target.take(e, g)) mine.push(e);

    // Non-note elements: attributes (filtered per staff), directions, barlines, print…
    const others: { onset: number; el: Element }[] = [];
    for (const e of evs) {
      if (e.kind !== 'other') continue;
      const tag = e.el.tagName;
      if (tag === 'attributes') {
        const a = attributesFor(doc, e.el, target.staff);
        if (a) others.push({ onset: e.onset, el: a });
      } else if (tag === 'direction') {
        const hasTempo = !!e.el.querySelector('sound[tempo]');
        const st = e.staff;
        const keep =
          mode === 'staves'
            ? st ? st === target.staff : isFirstTarget || hasTempo
            : st ? st === target.staff : true;
        if (keep) {
          const d = e.el.cloneNode(true) as Element;
          first(d, 'staff')?.remove();
          others.push({ onset: e.onset, el: d });
        }
      } else if (tag === 'harmony' || tag === 'figured-bass') {
        if (isFirstTarget) others.push({ onset: e.onset, el: e.el.cloneNode(true) as Element });
      } else {
        // print, barline (repeats/endings), sound, bookmark…: structure, needed by every part
        others.push({ onset: e.onset, el: e.el.cloneNode(true) as Element });
      }
    }
    const barlines = others.filter((o) => o.el.tagName === 'barline');
    const leftBars = barlines.filter((o) => (o.el.getAttribute('location') ?? 'right') === 'left');
    const rightBars = barlines.filter((o) => (o.el.getAttribute('location') ?? 'right') !== 'left');
    const inline = others.filter((o) => o.el.tagName !== 'barline');

    for (const o of leftBars) out.appendChild(o.el);
    const realNotes = mine.filter((e) => !e.rest);
    if (!realNotes.length) {
      for (const o of inline) out.appendChild(o.el);
      out.appendChild(wholeRest(doc, measureDur));
    } else {
      // voices of this target, in order; voice 1 of the new part also carries the inline elements
      const voiceIds = [...new Set(mine.map((e) => `${e.staff}|${e.voice}`))];
      let cursorEnd = 0;
      voiceIds.forEach((vid, vi) => {
        const voiceNum = String(vi + 1);
        const evsV = mine.filter((e) => `${e.staff}|${e.voice}` === vid);
        // chord groups by onset
        const byOnset = new Map<number, Ev[]>();
        for (const e of evsV) (byOnset.get(e.onset) ?? byOnset.set(e.onset, []).get(e.onset)!).push(e);
        const items: { onset: number; els: Element[]; dur: number }[] = [];
        for (const [onset, g] of [...byOnset.entries()].sort((a, b) => a[0] - b[0])) {
          // duration of the group: the (former) leading note's duration, or the longest
          const dur = Math.max(...g.map((e) => num(e.el, 'duration', 0)));
          const graceOnly = g.every((e) => first(e.el, 'grace'));
          const els = g
            .sort((a, b) => a.midi - b.midi)
            .map((e, i) => {
              const n = noteCopy(e, i > 0);
              const v = first(n, 'voice');
              if (v) v.textContent = voiceNum;
              else {
                const nv = doc.createElement('voice');
                nv.textContent = voiceNum;
                n.appendChild(nv);
              }
              return n;
            });
          items.push({ onset, els, dur: graceOnly ? 0 : dur });
        }
        let t = 0;
        if (vi > 0) {
          const b = doc.createElement('backup');
          const du = doc.createElement('duration');
          du.textContent = String(cursorEnd);
          b.appendChild(du);
          if (cursorEnd > 0) out.appendChild(b);
          t = 0;
        }
        const inl = vi === 0 ? [...inline] : [];
        for (const it of items) {
          while (inl.length && inl[0].onset <= it.onset) {
            const o = inl.shift()!;
            if (o.onset > t) {
              for (const f of gapFill(doc, divisions, o.onset - t, voiceNum, vi === 0)) out.appendChild(f);
              t = o.onset;
            }
            out.appendChild(o.el);
          }
          if (it.onset > t) for (const f of gapFill(doc, divisions, it.onset - t, voiceNum, vi === 0)) out.appendChild(f);
          else if (it.onset < t) continue; // overlapping notes in one voice (OCR noise): drop
          for (const el of it.els) out.appendChild(el);
          t = it.onset + it.dur;
        }
        for (const o of inl) out.appendChild(o.el);
        if (vi === 0 && t < measureDur && measureDur - t < measureDur) {
          // fill the rest of the measure so following measures line up
          for (const f of gapFill(doc, divisions, measureDur - t, voiceNum, true)) out.appendChild(f);
          t = measureDur;
        }
        cursorEnd = t;
      });
    }
    for (const o of rightBars) out.appendChild(o.el);
    part.appendChild(out);
  }
  return part;
}

/** Split part `partId`; returns the new MusicXML text and the names of the new parts. */
export function splitPart(
  xml: string,
  partId: string,
  mode: SplitMode,
  opts: { staff?: number; names?: string[] } = {},
): { xml: string; names: string[] } {
  const doc = parseXml(xml);
  const root = doc.documentElement;
  const src = [...root.querySelectorAll(':scope > part')].find((p) => p.getAttribute('id') === partId);
  const sp = [...root.querySelectorAll(':scope > part-list > score-part')].find((p) => p.getAttribute('id') === partId);
  if (!src || !sp) throw new Error(`Part ${partId} not found`);
  const info = analyzeParts(xml).find((p) => p.id === partId)!;
  const base = info.name && !/^P\d+$/.test(info.name) ? info.name : 'Track';

  let targets: Target[];
  if (mode === 'staves') {
    const n = info.staves;
    const plural = /^voices$/i.test(base);
    targets = Array.from({ length: n }, (_, i) => ({
      staff: i + 1,
      name: opts.names?.[i] ?? (plural ? `Voice ${i + 1}` : `${base} ${i + 1}`),
      take: (e: Ev) => e.staff === i + 1,
    }));
  } else if (mode === 'voices') {
    const staff = opts.staff ?? 1;
    const vs = info.voices[staff - 1] ?? [];
    if (vs.length < 2) throw new Error('This staff has only one voice');
    targets = vs.map((v, i) => ({
      staff,
      name: opts.names?.[i] ?? (vs.length === 2 ? `${base} (${i === 0 ? 'upper' : 'lower'})` : `${base} (voice ${i + 1})`),
      take: (e: Ev) => e.staff === staff && e.voice === v,
    }));
    // Rests of the original voices go with their voice; notes of other staves are dropped.
  } else {
    const staff = opts.staff ?? 1;
    const top = (e: Ev, g: Ev[]) => {
      const pitched = g.filter((x) => !x.rest);
      if (!pitched.length) return e.rest;
      return e.midi === Math.max(...pitched.map((x) => x.midi)) && e === pitched.find((x) => x.midi === e.midi);
    };
    const bottom = (e: Ev, g: Ev[]) => {
      const pitched = g.filter((x) => !x.rest);
      if (!pitched.length) return e.rest;
      return e.midi === Math.min(...pitched.map((x) => x.midi)) && e === pitched.find((x) => x.midi === e.midi);
    };
    targets = [
      { staff, name: opts.names?.[0] ?? `${base} (upper)`, take: (e, g) => e.staff === staff && top(e, g) },
      { staff, name: opts.names?.[1] ?? `${base} (lower)`, take: (e, g) => e.staff === staff && bottom(e, g) },
    ];
  }

  // "Soprano/Alto", "Tenor & Bass", "S/A": a name that already lists the voices gives their names.
  const pieces = base.split(/\s*[/&+]\s*|\s+and\s+/i).map((x) => x.trim()).filter(Boolean);
  if (!opts.names && pieces.length === targets.length && targets.length > 1) targets.forEach((t, i) => (t.name = pieces[i]));

  const newIds = targets.map((_, i) => `${partId}-${i + 1}`);
  // part-list: one score-part per target (copy of the original with new ids/names)
  targets.forEach((t, i) => {
    const copy = sp.cloneNode(true) as Element;
    copy.setAttribute('id', newIds[i]);
    const pn = copy.querySelector('part-name');
    if (pn) pn.textContent = t.name;
    else {
      const el = doc.createElement('part-name');
      el.textContent = t.name;
      copy.insertBefore(el, copy.firstChild);
    }
    copy.querySelector('part-abbreviation')?.remove();
    copy.querySelector('part-name-display')?.remove();
    for (const el of copy.querySelectorAll('[id]')) el.setAttribute('id', `${newIds[i]}-${el.getAttribute('id')}`);
    for (const el of copy.querySelectorAll('instrument[id]')) el.setAttribute('id', `${newIds[i]}-${el.getAttribute('id')}`);
    sp.parentNode!.insertBefore(copy, sp);
  });
  sp.remove();
  // the parts themselves
  targets.forEach((t, i) => {
    const p = buildPart(doc, src, newIds[i], t, mode, i === 0);
    src.parentNode!.insertBefore(p, src);
  });
  src.remove();
  return { xml: new XMLSerializer().serializeToString(doc), names: targets.map((t) => t.name) };
}

/**
 * OCR default: two (or more) treble-clef staves joined in one part next to a real piano part
 * (treble + bass) are separate vocal parts (e.g. "Part I"/"Part II" with a bracket) → one track each.
 */
export function autoSplitVocalStaves(xml: string): { xml: string; changed: boolean } {
  let parts: PartInfo[];
  try {
    parts = analyzeParts(xml);
  } catch {
    return { xml, changed: false };
  }
  const hasPiano = parts.some((p) => p.staves === 2 && p.clefs[0] === 'G' && p.clefs[1] === 'F');
  if (!hasPiano) return { xml, changed: false };
  let out = xml;
  let changed = false;
  for (const p of parts) {
    if (p.staves >= 2 && p.clefs.every((c) => c === 'G')) {
      try {
        // A name read from the staff labels ("Soprano/Alto") names the tracks; else Voice 1, 2…
        const pieces = p.name.split(/\s*[/&+]\s*|\s+and\s+/i).filter((x) => x.trim());
        const names = pieces.length === p.staves ? undefined : Array.from({ length: p.staves }, (_, i) => `Voice ${i + 1}`);
        out = splitPart(out, p.id, 'staves', { names }).xml;
        changed = true;
      } catch {
        /* keep the unsplit part */
      }
    }
  }
  return { xml: out, changed };
}
