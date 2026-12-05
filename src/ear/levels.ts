/** Ear trainer: sections and chapters (levels). Item ids are always in canonical wheel order. */
import { CUSTOM_ID, type ExerciseKey, type LevelDef, type SectionId } from './types';
import { itemsFor } from './theory';

export interface SectionDef { id: SectionId; title: string; blurb: string }

export const SECTIONS: SectionDef[] = [
  { id: 'intervals', title: 'Intervals', blurb: 'Hear the distance between two notes.' },
  { id: 'chords', title: 'Chords', blurb: 'Hear the colour of a chord.' },
];

const IV = (...ids: string[]) => ids;
const L = (id: string, section: SectionId, title: string, blurb: string, ids: string[]): LevelDef =>
  ({ id, section, title, blurb, itemIds: canonicalOrder(section, ids) });

/** Sort ids into canonical order for a section (unknown ids are dropped, duplicates removed). */
export function canonicalOrder(section: SectionId, ids: string[]): string[] {
  const set = new Set(ids);
  return itemsFor(section).filter((i) => set.has(i.id)).map((i) => i.id);
}

const I1 = IV('m3', 'M3', 'P8');
const I2 = [...I1, 'P4', 'P5'];
const I3 = [...I2, 'm2', 'M2', 'm9', 'M9'];
const I4 = [...I3, 'm6', 'M6'];
const I5 = [...I4, 'm7', 'M7', 'TT'];
const C1 = IV('maj', 'min');
const C2 = IV('maj7', 'dom7', 'min7');
const C3 = [...C1, 'dim', 'aug'];
const C4 = [...C3, 'sus2', 'sus4'];
const C5 = [...C2, 'm7b5', 'dim7', 'mMaj7'];

export const LEVELS: LevelDef[] = [
  L('intervals-1', 'intervals', 'Thirds and octaves', 'Two friendly sounds and the octave.', I1),
  L('intervals-2', 'intervals', 'Fourths and fifths', 'Add the open, hollow intervals.', I2),
  L('intervals-3', 'intervals', 'Seconds and ninths', 'Close neighbours, and their wide cousins.', I3),
  L('intervals-4', 'intervals', 'Sixths', 'Warm, wide sixths join in.', I4),
  L('intervals-5', 'intervals', 'Sevenths and the tritone', 'The tense ones, including the devil\'s interval.', I5),
  L('intervals-6', 'intervals', 'All intervals', 'Everything from the minor 2nd to the major 9th.', itemsFor('intervals').map((i) => i.id)),
  L('chords-1', 'chords', 'Major or minor', 'Bright or dark? Start here.', C1),
  L('chords-2', 'chords', 'Seventh chords', 'Major, dominant and minor sevenths.', C2),
  L('chords-3', 'chords', 'Diminished and augmented', 'Add the tense and the dreamy triads.', C3),
  L('chords-4', 'chords', 'Suspended', 'Chords that hang in the air.', C4),
  L('chords-5', 'chords', 'More sevenths', 'Half-diminished, diminished and minor-major.', C5),
  L('chords-6', 'chords', 'All chords', 'Every chord quality in one go.', itemsFor('chords').map((i) => i.id)),
];

export function levelsFor(section: SectionId): LevelDef[] { return LEVELS.filter((l) => l.section === section); }
export function getLevel(id: string): LevelDef | undefined { return LEVELS.find((l) => l.id === id); }

export function customLevel(section: SectionId, itemIds: string[]): LevelDef {
  return {
    id: CUSTOM_ID, section, title: 'Custom', blurb: 'Your own mix of answers.',
    itemIds: canonicalOrder(section, itemIds), custom: true,
  };
}

/** 'intervals:3' for a built-in level, 'chords:custom:maj,min,dim' for a custom one (ids in canonical order). */
export function exerciseKey(level: LevelDef): ExerciseKey {
  if (level.custom || level.id === CUSTOM_ID) {
    return `${level.section}:${CUSTOM_ID}:${canonicalOrder(level.section, level.itemIds).join(',')}`;
  }
  const n = level.id.slice(level.id.lastIndexOf('-') + 1);
  return `${level.section}:${n}`;
}
