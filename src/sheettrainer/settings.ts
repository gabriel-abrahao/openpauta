/** Sheet trainer settings and the custom chapter's config, in the Dexie kv table ('sheet:settings', 'sheet:custom'). */
import { db } from '../library/db';
import { notifyFolder } from '../ear/settings';
import type { CustomConfig } from './model';
import { DEFAULT_CUSTOM, sanitizeCustom } from './levels';

export interface SheetSettings {
  exerciseCount: number;     // per chapter, 5..50, default 10
  checkOn: boolean;          // corner switch: false = free playground
  showNoteNames: boolean;    // letters under the notes on the staff
  showKeyLabels: boolean;    // a letter on every white key (otherwise only the C keys)
  autoAdvance: boolean;      // move on ~1.2 s after a finished phrase
  vibrate: boolean;          // on wrong keys
  autoPlay: boolean;         // play the sheet after each finished exercise (right or wrong)
}
export const DEFAULT_SHEET_SETTINGS: SheetSettings = { exerciseCount: 10, checkOn: true, showNoteNames: false, showKeyLabels: false, autoAdvance: false, vibrate: true, autoPlay: true };
export const SHEET_SETTINGS_KEY = 'sheet:settings';
export const SHEET_CUSTOM_KEY = 'sheet:custom';

export function sanitizeSheetSettings(raw: unknown): SheetSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SHEET_SETTINGS;
  const b = (v: unknown, x: boolean) => (typeof v === 'boolean' ? v : x);
  const n = typeof r.exerciseCount === 'number' && Number.isFinite(r.exerciseCount) ? Math.min(50, Math.max(5, Math.round(r.exerciseCount))) : d.exerciseCount;
  return { exerciseCount: n, checkOn: b(r.checkOn, d.checkOn), showNoteNames: b(r.showNoteNames, d.showNoteNames), showKeyLabels: b(r.showKeyLabels, d.showKeyLabels), autoAdvance: b(r.autoAdvance, d.autoAdvance), vibrate: b(r.vibrate, d.vibrate), autoPlay: b(r.autoPlay, d.autoPlay) };
}

let cache: SheetSettings | null = null;
export async function loadSheetSettings(): Promise<SheetSettings> {
  if (cache) return { ...cache };
  let stored: unknown;
  try { stored = (await db.kv.get(SHEET_SETTINGS_KEY))?.value; } catch { /* defaults */ }
  cache = sanitizeSheetSettings(stored);
  return { ...cache };
}
let chain: Promise<unknown> = Promise.resolve();
export function saveSheetSettings(patch: Partial<SheetSettings>): Promise<SheetSettings> {
  const run = async () => {
    const next = sanitizeSheetSettings({ ...(await loadSheetSettings()), ...patch });
    cache = next;
    try { await db.kv.put({ key: SHEET_SETTINGS_KEY, value: next }); } catch { /* keep in memory */ }
    void notifyFolder();
    return { ...next };
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
export async function loadCustomConfig(): Promise<CustomConfig> {
  try { return sanitizeCustom((await db.kv.get(SHEET_CUSTOM_KEY))?.value ?? DEFAULT_CUSTOM); } catch { return { ...DEFAULT_CUSTOM }; }
}
export async function saveCustomConfig(c: CustomConfig): Promise<void> {
  try { await db.kv.put({ key: SHEET_CUSTOM_KEY, value: sanitizeCustom(c) }); } catch { /* ignore */ }
  void notifyFolder();
}
/** Test helper: forget the in-memory copy after the kv rows were changed elsewhere. */
export function resetSheetSettingsCache(): void { cache = null; }
