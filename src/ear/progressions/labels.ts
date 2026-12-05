/** Chord progression trainer: how answers and questions are named on screen (pure functions, shared by views and tests). */
import type { WheelItem, WheelLabels } from '../types';
import { getNumeral, labelStyle, numeralHtml, numeralName, numeralParts, numeralText } from './theory';
import type { Mode, NumeralDef, ProgLevel, ProgQuestion } from './types';

export function levelModes(level: Pick<ProgLevel, 'mode'>): Mode[] {
  return level.mode === 'both' ? ['major', 'minor'] : [level.mode];
}

export const isClassical = (level: Pick<ProgLevel, 'mode'>, minorFlat: boolean): boolean => labelStyle(levelModes(level), minorFlat).classical;

export function numeralLabelFor(id: string, level: Pick<ProgLevel, 'mode'>, minorFlat: boolean): string {
  const d = getNumeral(id);
  return d ? numeralText(numeralParts(d, isClassical(level, minorFlat))) : id;
}
export function numeralHtmlFor(id: string, level: Pick<ProgLevel, 'mode'>, minorFlat: boolean): string {
  const d = getNumeral(id);
  return d ? numeralHtml(numeralParts(d, isClassical(level, minorFlat))) : id;
}
/** 'Dominant · V' */
export function fullName(id: string, level: Pick<ProgLevel, 'mode'>, minorFlat: boolean): string {
  const d = getNumeral(id);
  return d ? `${numeralName(d, levelModes(level))} · ${numeralLabelFor(id, level, minorFlat)}` : id;
}

/** Wheel wedges: numerals when short (the full name appears on press), 'Dominant · V' when full. */
export function wheelItems(level: ProgLevel, minorFlat: boolean, labels: WheelLabels): WheelItem[] {
  const n = level.itemIds.length;
  return level.itemIds.map((id) => {
    const d = getNumeral(id) as NumeralDef;
    const num = numeralLabelFor(id, level, minorFlat);
    const full = fullName(id, level, minorFlat);
    const label = labels === 'full' || n > 8 ? full : num;
    return { id, label, short: num, colorSlot: d.colorSlot };
  });
}

/** 'In E♭ major · vi (Cm) is the relative minor' when the progression uses the relative tonic. */
export function questionCaption(q: ProgQuestion, level: Pick<ProgLevel, 'mode'>, minorFlat: boolean): string {
  const rel = q.chords.findIndex((c) => { const d = getNumeral(c.id); return d?.relative && d.relative === (q.mode === 'major' ? 'minor' : 'major') && d.modes.includes(q.mode) && d.group !== 'inversions'; });
  let cap = `In ${q.keyName}`;
  if (rel >= 0) {
    const d = getNumeral(q.chords[rel].id)!;
    cap += ` · ${numeralLabelFor(d.id, level, minorFlat)} (${q.chords[rel].symbol}) is the relative ${d.relative}`;
  }
  return cap;
}
