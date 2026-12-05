/**
 * Progression trainer settings, stored in the Dexie `kv` table (key 'ear:prog:settings') and, like the sheet trainer's,
 * carried in backups (see exportEarData / mergeEarData in ../progress.ts). The custom chapter config lives under
 * 'ear:prog:custom'. Values are validated on load: unknown or out of range values fall back to the defaults.
 */
import { db } from '../../library/db';
import { notifyFolder } from '../settings';
import { DEFAULT_CUSTOM, sanitizeCustomConfig, type ProgCustomConfig } from './levels';
import type { ProgSettings } from './types';

export const PROG_SETTINGS_KEY = 'ear:prog:settings';
export const PROG_CUSTOM_KEY = 'ear:prog:custom';

export const DEFAULT_PROG_SETTINGS: ProgSettings = {
  exerciseCount: 10,
  tempoBpm: 60,
  chordBeats: 1,
  instrument: 'piano',
  chordPlay: 'block',
  playKey: false,   // off by default: a cadence before the exercise sounds like a second, 'wrong' progression
  firstGiven: 'auto',
  voiceLeading: 'smooth',
  bassNote: true,
  register: 'middle',
  length: 0,
  minorFlat: false,
  sameKeyChance: 0.33,
  wheelLabels: 'short',
  autoAdvance: false,
  vibrate: true,
  hideSheet: false,
};

const num = (v: unknown, min: number, max: number, d: number, round = false): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return d;
  const c = Math.min(max, Math.max(min, v));
  return round ? Math.round(c) : c;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export function sanitizeProgSettings(raw: unknown): ProgSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PROG_SETTINGS;
  const len = num(r.length, 0, 6, d.length, true);
  return {
    exerciseCount: num(r.exerciseCount, 5, 50, d.exerciseCount, true),
    tempoBpm: num(r.tempoBpm, 40, 160, d.tempoBpm, true),
    chordBeats: r.chordBeats === 2 ? 2 : 1,
    instrument: oneOf(r.instrument, ['piano', 'guitar'], d.instrument),
    chordPlay: oneOf(r.chordPlay, ['block', 'arpeggio'], d.chordPlay),
    playKey: bool(r.playKey, d.playKey),
    firstGiven: oneOf(r.firstGiven, ['auto', 'on', 'off'], d.firstGiven),
    voiceLeading: oneOf(r.voiceLeading, ['smooth', 'root'], d.voiceLeading),
    bassNote: bool(r.bassNote, d.bassNote),
    register: oneOf(r.register, ['low', 'middle', 'high'], d.register),
    length: len === 1 ? 2 : len,
    minorFlat: bool(r.minorFlat, d.minorFlat),
    sameKeyChance: num(r.sameKeyChance, 0, 1, d.sameKeyChance),
    wheelLabels: oneOf(r.wheelLabels, ['short', 'full'], d.wheelLabels),
    autoAdvance: bool(r.autoAdvance, d.autoAdvance),
    vibrate: bool(r.vibrate, d.vibrate),
    hideSheet: bool(r.hideSheet, d.hideSheet),
  };
}

let cache: ProgSettings | null = null;
let loading: Promise<ProgSettings> | null = null;
let chain: Promise<unknown> = Promise.resolve();
const listeners = new Set<(s: ProgSettings) => void>();

export function loadProgSettings(): Promise<ProgSettings> {
  if (cache) return Promise.resolve({ ...cache });
  loading ??= (async () => {
    let stored: unknown;
    try { stored = (await db.kv.get(PROG_SETTINGS_KEY))?.value; } catch { /* defaults */ }
    cache = sanitizeProgSettings(stored);
    return cache;
  })().finally(() => { loading = null; });
  return loading.then((s) => ({ ...s }));
}

export function getProgSettings(): ProgSettings { return { ...(cache ?? DEFAULT_PROG_SETTINGS) }; }

export function saveProgSettings(patch: Partial<ProgSettings>): Promise<ProgSettings> {
  const run = async () => {
    const cur = await loadProgSettings();
    const next = sanitizeProgSettings({ ...cur, ...patch });
    cache = next;
    try { await db.kv.put({ key: PROG_SETTINGS_KEY, value: next }); } catch { /* keep the in-memory value */ }
    for (const cb of [...listeners]) cb({ ...next });
    void notifyFolder();
    return { ...next };
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

/** After a restore: forget the cached copy. */
export function resetProgSettingsCache(): void { cache = null; }
export function onProgSettingsChanged(cb: (s: ProgSettings) => void): () => void { listeners.add(cb); return () => listeners.delete(cb); }

export async function loadProgCustom(): Promise<ProgCustomConfig> {
  try { return sanitizeCustomConfig((await db.kv.get(PROG_CUSTOM_KEY))?.value); } catch { return { ...DEFAULT_CUSTOM }; }
}
export async function saveProgCustom(cfg: ProgCustomConfig): Promise<void> {
  await db.kv.put({ key: PROG_CUSTOM_KEY, value: sanitizeCustomConfig(cfg) });
  void notifyFolder();
}
