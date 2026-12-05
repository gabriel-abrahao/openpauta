/**
 * Chord progression generator. Pure TypeScript, deterministic given a seed (or an injected rng).
 *  - key memory: sameKeyChance (default 0.33) of staying in the previous key (same tonic AND mode), else one of the others
 *  - progressions: a shuffled bag of curated idioms of the level plus constrained random walks (T → S → D → T),
 *    never the same progression twice in a row; walks favour chords that came up less often
 */
import { mulberry32 } from '../generator';
import type { Fn, Mode, NumeralDef, ProgGenerator, ProgLevel, ProgQuestion, ProgSettings } from './types';
import { cadenceIds, getNumeral, keyName, realizeChain, spellKey } from './theory';

export interface ProgGeneratorOptions {
  level: ProgLevel;
  settings: Pick<ProgSettings, 'register' | 'voiceLeading' | 'bassNote' | 'length' | 'sameKeyChance'>;
  rng?: () => number;
  seed?: number;
}

const FN_W: Record<Fn, Record<Fn, number>> = {
  T: { T: 0.25, P: 1, S: 1.6, D: 1.1, X: 0.7 },
  P: { T: 0.4, P: 0.5, S: 2, D: 0.8, X: 0.6 },
  S: { T: 0.6, P: 0.3, S: 0.7, D: 2.6, X: 0.5 },
  D: { T: 4, P: 1, S: 0.15, D: 0.25, X: 0.2 },
  X: { T: 1, P: 1, S: 1, D: 1, X: 1 },
};
/** Chords that must resolve in a particular way (when the targets are on the wheel). */
const FORCE: Record<string, string[]> = {
  I64: ['V', 'V7', 'V65', 'V43'], i64: ['V', 'V7', 'V65', 'V43'],
  IV64: ['I', 'I6'], V64: ['I', 'I6', 'i', 'i6'],
  V43: ['I', 'I6', 'i', 'i6'], V42: ['I6', 'i6'], V65: ['I', 'i', 'vi'], ii65: ['V', 'V7', 'V65', 'V43', 'I64'],
};

export function pickWeighted<T>(items: T[], weights: number[], rng: () => number): T {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return items[Math.floor(rng() * items.length)];
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r < 0) return items[i]; }
  return items[items.length - 1];
}

/** A random functional walk of `len` chords over `pool` (all valid in the key's mode). */
export function walkProgression(pool: NumeralDef[], len: number, rng: () => number, usage: Map<string, number> = new Map()): string[] {
  const ids = new Set(pool.map((d) => d.id));
  const usable = pool.filter((d) => !d.of || ids.has(d.of));
  const out: NumeralDef[] = [];
  const use = (d: NumeralDef) => 1 / (1 + 0.5 * (usage.get(d.id) ?? 0));
  for (let i = 0; i < len; i++) {
    const last = i === len - 1;
    const prev = out[i - 1];
    const forced = prev ? (prev.of ? [prev.of, prev.of + '7'].filter((x) => ids.has(x)) : (FORCE[prev.id] ?? []).filter((x) => ids.has(x))) : [];
    const cands = usable.filter((d) => !(last && (d.of || d.inversion > 0)) && !(i === 0 && d.of));
    const w = cands.map((d) => {
      let x = use(d);
      if (!prev) {
        x *= d.fn === 'T' ? (d.inversion === 0 ? 6 : 0.1) : d.fn === 'X' ? 0 : 0.35;
      } else {
        x *= FN_W[prev.fn][d.fn];
        if (d.id === prev.id) x *= 0;
        else if (d.semis === prev.semis && d.degree === prev.degree) x *= 0.8;
        if (forced.length) x *= forced.includes(d.id) ? 25 : prev.of ? 0 : 0.02;
        if (d.of && i >= len - 1) x = 0;
      }
      if (last) x *= d.fn === 'T' ? 6 : d.fn === 'D' ? 0.25 : 0.35;
      return x;
    });
    let pick = pickWeighted(cands, w, rng);
    if (prev && pick.id === prev.id && cands.length > 1) pick = cands.find((d) => d.id !== prev.id)!;
    out.push(pick);
  }
  return out.map((d) => d.id);
}

export function createProgressionGenerator(opts: ProgGeneratorOptions): ProgGenerator {
  const rng = opts.rng ?? (opts.seed !== undefined ? mulberry32(opts.seed) : Math.random);
  const { level, settings: s } = opts;
  const sameKeyChance = typeof s.sameKeyChance === 'number' ? s.sameKeyChance : 0.33;
  const defs = level.itemIds.map((id) => getNumeral(id)).filter((d): d is NumeralDef => !!d);
  if (!defs.length) throw new Error('createProgressionGenerator: no valid chords');
  const poolFor = (m: Mode) => defs.filter((d) => d.modes.includes(m));
  const modes: Mode[] = (['major', 'minor'] as Mode[]).filter((m) => (level.mode === 'both' || level.mode === m) && poolFor(m).length > 0);
  if (!modes.length) throw new Error('createProgressionGenerator: no chord fits the key mode');
  const keys: { pc: number; mode: Mode }[] = modes.flatMap((mode) => Array.from({ length: 12 }, (_, pc) => ({ pc, mode })));

  let index = 0;
  let prevKey: { pc: number; mode: Mode } | undefined;
  let prevProg = '';
  const usage = new Map<string, number>();
  const bags = new Map<string, string[][]>();

  function nextKey(): { pc: number; mode: Mode } {
    if (!prevKey) return keys[Math.floor(rng() * keys.length)];
    if (rng() < sameKeyChance) return prevKey;
    const others = keys.filter((k) => !(k.pc === prevKey!.pc && k.mode === prevKey!.mode));
    return others[Math.floor(rng() * others.length)];
  }

  function nextLength(): number {
    if (s.length && s.length > 0) return Math.min(6, Math.max(2, Math.round(s.length)));
    return level.lengths[Math.floor(rng() * level.lengths.length)];
  }

  function refill(mode: Mode, len: number): string[][] {
    const pool = poolFor(mode);
    const poolIds = new Set(pool.map((d) => d.id));
    const cur = level.idioms.filter((i) => (i.mode === 'both' || i.mode === mode) && i.ids.length === len && i.ids.every((id) => poolIds.has(id))).map((i) => i.ids);
    const walks: string[][] = [];
    const extra = Math.max(6, cur.length);
    for (let k = 0; k < extra; k++) walks.push(walkProgression(pool, len, rng, usage));
    const seen = new Set<string>();
    const all = [...cur, ...walks].filter((p) => { const j = p.join(' '); if (seen.has(j)) return false; seen.add(j); return true; });
    for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
    return all;
  }

  function nextProgression(mode: Mode, len: number): string[] {
    const k = `${mode}:${len}`;
    let bag = bags.get(k) ?? [];
    for (let tries = 0; tries < 6; tries++) {
      if (!bag.length) bag = refill(mode, len);
      const pos = bag.findIndex((p) => p.join(' ') !== prevProg);
      const [p] = bag.splice(pos < 0 ? 0 : pos, 1);
      if (p.join(' ') !== prevProg) { bags.set(k, bag); return p; }
    }
    bags.set(k, bag);
    // a single possible progression (tiny custom set): vary it by one more walk
    for (let t = 0; t < 20; t++) { const w = walkProgression(poolFor(mode), len, rng, usage); if (w.join(' ') !== prevProg) return w; }
    return walkProgression(poolFor(mode), len, rng, usage);
  }

  return {
    next(): ProgQuestion {
      const key = nextKey();
      const len = nextLength();
      const ids = nextProgression(key.mode, len);
      for (const id of ids) usage.set(id, (usage.get(id) ?? 0) + 1);
      const cad = cadenceIds(key.mode);
      const sk = spellKey(key.pc, key.mode, [...ids, ...cad]);
      const vo = { register: s.register, smooth: s.voiceLeading === 'smooth', bass: s.bassNote };
      const cadence = realizeChain(sk, cad, vo);
      const chords = realizeChain(sk, ids, vo, cadence[cadence.length - 1].notes.map((n) => n.midi));
      const q: ProgQuestion = {
        index: index++, levelId: level.id, keyTonic: key.pc, mode: key.mode, tonicName: sk.tonicName,
        keyName: sk.name, ids, chords, cadence, keyChanged: !prevKey || prevKey.pc !== key.pc || prevKey.mode !== key.mode,
      };
      prevKey = key;
      prevProg = ids.join(' ');
      return q;
    },
  };
}

export { keyName };
