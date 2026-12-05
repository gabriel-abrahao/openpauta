/**
 * Ear trainer progress: results per chapter key, stored in the Dexie `kv` table under 'ear:progress' as one object
 *   { v: 1, sessions: { [ExerciseKey]: SessionResult[] }, best?: { [ExerciseKey]: { correct, total, percent } } }
 * `sessions[key]` is newest first and capped at 20; `best` keeps the personal best even after its session was dropped
 * by the cap. Percent = correct / total * 100 (sessions may have different totals).
 *
 * Also here: exportEarData / mergeEarData, the optional `ear` field of backups and library.json (settings, progress,
 * custom-chapter selections).
 */
import { db } from '../library/db';
import type { Comparison, ExerciseKey, ProgressSummary, SectionId, SessionResult } from './types';
import { CUSTOM_KEY, CUSTOM_SECTIONS, SETTINGS_KEY, notifyFolder, reloadSettings, sanitizeSettings } from './settings';
import type { EarSettings } from './types';
import { SHEET_CUSTOM_KEY, SHEET_RHYTHM_CUSTOM_KEY, SHEET_SETTINGS_KEY, resetSheetSettingsCache, sanitizeSheetSettings } from '../sheettrainer/settings';
import { sanitizeCustom } from '../sheettrainer/levels';
import { sanitizeRhythmCustom } from '../sheettrainer/rhythmLevels';
import { PROG_CUSTOM_KEY, PROG_SETTINGS_KEY, resetProgSettingsCache, sanitizeProgSettings } from './progressions/settings';
import { sanitizeCustomConfig as sanitizeProgCustom } from './progressions/levels';

export const PROGRESS_KEY = 'ear:progress';
export const MAX_SESSIONS = 20;

type Best = { correct: number; total: number; percent: number };
interface Store {
  v: 1;
  sessions: Record<ExerciseKey, SessionResult[]>;
  best?: Record<ExerciseKey, Best>;
}

const pct = (r: { correct: number; total: number }) => (r.total > 0 ? (r.correct / r.total) * 100 : 0);

function validSession(r: unknown): r is SessionResult {
  const s = r as SessionResult;
  return (
    !!s && typeof s.key === 'string' && typeof s.date === 'string' && Number.isFinite(s.correct) && Number.isFinite(s.total) &&
    s.total > 0 && s.correct >= 0 && s.correct <= s.total && Array.isArray(s.mistakes ?? [])
  );
}

function sanitizeStore(raw: unknown): Store {
  const out: Store = { v: 1, sessions: {}, best: {} };
  const r = raw as Partial<Store> | null;
  if (!r || typeof r !== 'object' || typeof r.sessions !== 'object' || !r.sessions) return out;
  for (const [key, list] of Object.entries(r.sessions)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter(validSession).map((s) => ({ ...s, key, mistakes: s.mistakes ?? [] }));
    if (ok.length) out.sessions[key] = ok.slice(0, MAX_SESSIONS);
  }
  for (const [key, b] of Object.entries(r.best ?? {})) {
    if (b && Number.isFinite(b.percent) && Number.isFinite(b.correct) && Number.isFinite(b.total)) out.best![key] = { correct: b.correct, total: b.total, percent: b.percent };
  }
  return out;
}

async function readStore(): Promise<Store> {
  try {
    return sanitizeStore((await db.kv.get(PROGRESS_KEY))?.value);
  } catch {
    return sanitizeStore(null);
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** Serialises read-modify-write cycles so quick successive saves never lose one another. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

async function writeStore(s: Store): Promise<void> {
  await db.kv.put({ key: PROGRESS_KEY, value: s });
  window.dispatchEvent(new CustomEvent('ear-progress-changed'));
  void notifyFolder();
}

function bestOf(store: Store, key: ExerciseKey): Best | undefined {
  let best = store.best?.[key];
  for (const s of store.sessions[key] ?? []) {
    const p = pct(s);
    if (!best || p > best.percent) best = { correct: s.correct, total: s.total, percent: p };
  }
  return best;
}

export function computeStars(percent: number): 0 | 1 | 2 | 3 {
  return percent >= 100 ? 3 : percent >= 80 ? 2 : percent >= 60 ? 1 : 0;
}

/** Compares with the previous result for the same key, then saves. */
export function saveResult(r: SessionResult): Promise<Comparison> {
  return exclusive(async () => {
    const store = await readStore();
    const list = store.sessions[r.key] ?? [];
    const previous = list[0];
    const prevBest = bestOf(store, r.key);
    const p = pct(r);
    let kind: Comparison['kind'] = 'first';
    let deltaPercent = 0;
    if (previous) {
      deltaPercent = Math.round((p - pct(previous)) * 100) / 100;
      kind = deltaPercent > 0 ? 'better' : deltaPercent < 0 ? 'worse' : 'same';
    }
    const isBest = !prevBest || p > prevBest.percent;
    store.sessions[r.key] = [{ ...r, mistakes: r.mistakes ?? [] }, ...list].slice(0, MAX_SESSIONS);
    if (isBest) (store.best ??= {})[r.key] = { correct: r.correct, total: r.total, percent: p };
    await writeStore(store);
    return { kind, deltaPercent, ...(previous ? { previous } : {}), isBest };
  });
}

function summarize(store: Store, key: ExerciseKey): ProgressSummary {
  const recent = store.sessions[key] ?? [];
  const best = bestOf(store, key);
  return { key, attempts: recent.length, ...(recent[0] ? { last: recent[0] } : {}), ...(best ? { best } : {}), recent: [...recent], stars: best ? computeStars(best.percent) : 0 };
}

export async function getSummary(key: ExerciseKey): Promise<ProgressSummary> {
  return summarize(await readStore(), key);
}

export async function getAllSummaries(): Promise<Record<ExerciseKey, ProgressSummary>> {
  const store = await readStore();
  const keys = new Set([...Object.keys(store.sessions), ...Object.keys(store.best ?? {})]);
  return Object.fromEntries([...keys].map((k) => [k, summarize(store, k)]));
}

/**
 * Soft "try this next" marker: the first level (in the given order) whose best is under 80 %, or never tried; undefined
 * when all are at 80 % or more. A level id may be given as the progress key itself ('intervals:3') or as a LevelDef id
 * ('intervals-3' or plain '3'): the key looked up is the first of id, `${section}:${id}`, and id with its first '-'
 * turned into ':' that has stored progress.
 */
export async function suggestNext(section: SectionId, levelIds: string[]): Promise<string | undefined> {
  const all = await getAllSummaries();
  for (const id of levelIds) {
    const k = [id, `${section}:${id}`, id.replace('-', ':')].find((c) => all[c]);
    const b = k ? all[k].best : undefined;
    if (!b || b.percent < 80) return id;
  }
  return undefined;
}

/** Forgets progress: every chapter of a section (keys start with `<section>:`), or everything. */
export function clearProgress(section?: SectionId): Promise<void> {
  return exclusive(async () => {
    const store = await readStore();
    if (!section) {
      store.sessions = {};
      store.best = {};
    } else {
      for (const k of Object.keys(store.sessions)) if (k.startsWith(`${section}:`)) delete store.sessions[k];
      for (const k of Object.keys(store.best ?? {})) if (k.startsWith(`${section}:`)) delete store.best![k];
    }
    await writeStore(store);
  });
}

/* ---------- backup / folder mirror ---------- */

/** The optional `ear` field of library.json / .smplib. */
export interface EarBackup {
  v: 1;
  settings?: EarSettings;
  progress?: Store;
  custom?: Partial<Record<SectionId, string[]>>;
  /** Sheet trainer: its settings ('sheet:settings', incl. the rhythm options) and the two custom chapter configs. Additive field. */
  sheet?: { settings?: unknown; custom?: unknown; rhythmCustom?: unknown };
  /** Chord progression trainer: its settings ('ear:prog:settings') and custom chapter config ('ear:prog:custom'). Additive field. */
  progressions?: { settings?: unknown; custom?: unknown };
}


/** Everything the ear trainer stored, or undefined if nothing (so library.json stays clean for non-users). */
export async function exportEarData(): Promise<EarBackup | undefined> {
  try {
    const out: EarBackup = { v: 1 };
    const s = (await db.kv.get(SETTINGS_KEY))?.value;
    if (s) out.settings = sanitizeSettings(s);
    const raw = (await db.kv.get(PROGRESS_KEY))?.value;
    if (raw) {
      const p = sanitizeStore(raw);
      if (Object.keys(p.sessions).length || Object.keys(p.best ?? {}).length) out.progress = p;
    }
    for (const sec of CUSTOM_SECTIONS) {
      const c = (await db.kv.get(CUSTOM_KEY(sec)))?.value;
      if (Array.isArray(c) && c.every((x) => typeof x === 'string')) (out.custom ??= {})[sec] = c as string[];
    }
    const sh: NonNullable<EarBackup['sheet']> = {};
    const ss = (await db.kv.get(SHEET_SETTINGS_KEY))?.value;
    if (ss && typeof ss === 'object') sh.settings = sanitizeSheetSettings(ss);
    const sc = (await db.kv.get(SHEET_CUSTOM_KEY))?.value;
    if (sc && typeof sc === 'object') sh.custom = sanitizeCustom(sc);
    const rc = (await db.kv.get(SHEET_RHYTHM_CUSTOM_KEY))?.value;
    if (rc && typeof rc === 'object') sh.rhythmCustom = sanitizeRhythmCustom(rc);
    if (Object.keys(sh).length) out.sheet = sh;
    const pg: NonNullable<EarBackup['progressions']> = {};
    const ps = (await db.kv.get(PROG_SETTINGS_KEY))?.value;
    if (ps && typeof ps === 'object') pg.settings = sanitizeProgSettings(ps);
    const pc = (await db.kv.get(PROG_CUSTOM_KEY))?.value;
    if (pc && typeof pc === 'object') pg.custom = sanitizeProgCustom(pc);
    if (Object.keys(pg).length) out.progressions = pg;
    return out.settings || out.progress || out.custom || out.sheet || out.progressions ? out : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Merges a backup's `ear` field into local data (restore is additive): sessions are united and de-duplicated by
 * key + date (newest 20 kept), bests take the higher percent, settings and custom selections are only taken when
 * nothing is stored locally. Safe to call repeatedly and with garbage / old backups (no `ear` field).
 */
export function mergeEarData(ear: unknown): Promise<void> {
  const e = ear as EarBackup | undefined;
  if (!e || typeof e !== 'object') return Promise.resolve();
  return exclusive(async () => {
    let progressChanged = false;
    let settingsChanged = false;
    if (e.progress) {
      const inc = sanitizeStore(e.progress);
      const store = await readStore();
      for (const [key, list] of Object.entries(inc.sessions)) {
        const have = store.sessions[key] ?? [];
        const seen = new Set(have.map((s) => s.date));
        const add = list.filter((s) => !seen.has(s.date));
        if (!add.length) continue;
        // Stable sort, newest first; ties keep the local order.
        store.sessions[key] = [...have, ...add].map((s, i) => ({ s, i })).sort((a, b) => (a.s.date < b.s.date ? 1 : a.s.date > b.s.date ? -1 : a.i - b.i)).map((x) => x.s).slice(0, MAX_SESSIONS);
        progressChanged = true;
      }
      for (const [key, b] of Object.entries(inc.best ?? {})) {
        const cur = bestOf(store, key);
        if (!cur || b.percent > cur.percent) {
          (store.best ??= {})[key] = b;
          progressChanged = true;
        }
      }
      if (progressChanged) await writeStore(store);
    }
    if (e.settings && !(await db.kv.get(SETTINGS_KEY))) {
      await db.kv.put({ key: SETTINGS_KEY, value: sanitizeSettings(e.settings) });
      settingsChanged = true;
    }
    for (const sec of CUSTOM_SECTIONS) {
      const c = e.custom?.[sec];
      if (Array.isArray(c) && c.every((x) => typeof x === 'string') && !(await db.kv.get(CUSTOM_KEY(sec)))) await db.kv.put({ key: CUSTOM_KEY(sec), value: c });
    }
    if (e.sheet && typeof e.sheet === 'object') {
      const put = async (key: string, value: unknown) => { if (value && typeof value === 'object' && !(await db.kv.get(key))) await db.kv.put({ key, value }); };
      await put(SHEET_SETTINGS_KEY, e.sheet.settings && sanitizeSheetSettings(e.sheet.settings));
      await put(SHEET_CUSTOM_KEY, e.sheet.custom && sanitizeCustom(e.sheet.custom));
      await put(SHEET_RHYTHM_CUSTOM_KEY, e.sheet.rhythmCustom && sanitizeRhythmCustom(e.sheet.rhythmCustom));
      resetSheetSettingsCache();
    }
    if (e.progressions && typeof e.progressions === 'object') {
      const put = async (key: string, value: unknown) => { if (value && typeof value === 'object' && !(await db.kv.get(key))) await db.kv.put({ key, value }); };
      await put(PROG_SETTINGS_KEY, e.progressions.settings && sanitizeProgSettings(e.progressions.settings));
      await put(PROG_CUSTOM_KEY, e.progressions.custom && sanitizeProgCustom(e.progressions.custom));
      resetProgSettingsCache();
    }
    if (settingsChanged) await reloadSettings();
  });
}

/** True when nothing of the ear trainer is stored here yet (a fresh browser): the folder mirror then restores from library.json. */
export async function earIsEmpty(): Promise<boolean> {
  return !(await exportEarData());
}
