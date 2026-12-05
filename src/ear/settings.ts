/**
 * Ear trainer settings, stored in the Dexie `kv` table (key 'ear:settings') so they travel with backups and the
 * folder mirror (see exportEarData / mergeEarData in progress.ts). Values are validated on load: anything unknown or
 * out of range falls back to the default (numbers are clamped).
 */
import { db } from '../library/db';
import type { EarSettings, SectionId } from './types';

export const DEFAULT_SETTINGS: EarSettings = {
  exerciseCount: 10,
  tempoBpm: 72,
  instrument: 'piano',
  intervalPlay: 'ascending',
  chordPlay: 'block',
  inversions: false,
  register: 'middle',
  sameKeyChance: 0.33,
  wheelLabels: 'short',
  autoAdvance: false,
  vibrate: true,
  hideSheet: false,
};

export const SETTINGS_KEY = 'ear:settings';
const CUSTOM_KEY = (s: SectionId) => `ear:custom:${s}`;

function num(v: unknown, min: number, max: number, dflt: number, round = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return dflt;
  const c = Math.min(max, Math.max(min, v));
  return round ? Math.round(c) : c;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], dflt: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : dflt;
}
function bool(v: unknown, dflt: boolean): boolean {
  return typeof v === 'boolean' ? v : dflt;
}

/** Turns anything (stored JSON, a backup, a patch) into a valid EarSettings; unknown/invalid fields get defaults. */
export function sanitizeSettings(raw: unknown): EarSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    exerciseCount: num(r.exerciseCount, 5, 50, d.exerciseCount, true),
    tempoBpm: num(r.tempoBpm, 40, 160, d.tempoBpm, true),
    instrument: oneOf(r.instrument, ['piano', 'guitar'], d.instrument),
    intervalPlay: oneOf(r.intervalPlay, ['ascending', 'descending', 'together', 'mixed'], d.intervalPlay),
    chordPlay: oneOf(r.chordPlay, ['block', 'arpeggio', 'both'], d.chordPlay),
    inversions: bool(r.inversions, d.inversions),
    register: oneOf(r.register, ['low', 'middle', 'high'], d.register),
    sameKeyChance: num(r.sameKeyChance, 0, 1, d.sameKeyChance),
    wheelLabels: oneOf(r.wheelLabels, ['short', 'full'], d.wheelLabels),
    autoAdvance: bool(r.autoAdvance, d.autoAdvance),
    vibrate: bool(r.vibrate, d.vibrate),
    hideSheet: bool(r.hideSheet, d.hideSheet),
  };
}

let cache: EarSettings | null = null;
let loading: Promise<EarSettings> | null = null;
let chain: Promise<unknown> = Promise.resolve();
const listeners = new Set<(s: EarSettings) => void>();

export function loadSettings(): Promise<EarSettings> {
  if (cache) return Promise.resolve({ ...cache });
  loading ??= (async () => {
    let stored: unknown;
    try {
      stored = (await db.kv.get(SETTINGS_KEY))?.value;
    } catch {
      /* storage unavailable: defaults */
    }
    cache = sanitizeSettings(stored);
    return cache;
  })().finally(() => {
    loading = null;
  });
  return loading.then((s) => ({ ...s }));
}

/** Synchronous copy of the settings; the defaults until loadSettings() / saveSettings() has resolved once. */
export function getSettings(): EarSettings {
  return { ...(cache ?? DEFAULT_SETTINGS) };
}

export function saveSettings(patch: Partial<EarSettings>): Promise<EarSettings> {
  const run = async () => {
    const cur = await loadSettings();
    const next = sanitizeSettings({ ...cur, ...patch });
    cache = next;
    try {
      await db.kv.put({ key: SETTINGS_KEY, value: next });
    } catch {
      /* keep the in-memory value */
    }
    for (const cb of [...listeners]) cb({ ...next });
    void notifyFolder();
    return { ...next };
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

/** Called after changes made by a restore, so the cache and subscribers see them. */
export function reloadSettings(): Promise<EarSettings> {
  cache = null;
  return loadSettings().then((s) => {
    for (const cb of [...listeners]) cb({ ...s });
    return s;
  });
}

export function onSettingsChanged(cb: (s: EarSettings) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Asks the folder mirror (if one is set up) to write library.json soon. Dynamic: the mirror is optional. */
export async function notifyFolder(): Promise<void> {
  try {
    (await import('../storage/folder')).scheduleFolderSync();
  } catch {
    /* no folder */
  }
}

/** Items chosen last time in the custom-chapter chooser (ids), or null if never chosen. */
export async function loadCustomSelection(section: SectionId): Promise<string[] | null> {
  try {
    const v = (await db.kv.get(CUSTOM_KEY(section)))?.value;
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
  } catch {
    return null;
  }
}

export async function saveCustomSelection(section: SectionId, ids: string[]): Promise<void> {
  await db.kv.put({ key: CUSTOM_KEY(section), value: [...ids] });
  void notifyFolder();
}

export const CUSTOM_SECTIONS: SectionId[] = ['intervals', 'chords'];
export { CUSTOM_KEY };
