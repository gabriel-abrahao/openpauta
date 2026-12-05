"""Ear trainer theory/levels/generator tests (no browser). Usage: python3 tests/ear_theory.py"""
import json, os, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "node_modules", ".bin")
OUT = "/tmp/ear_theory.cjs"


def build():
    esb = os.path.join(BIN, "esbuild")
    if os.path.exists(esb):
        cmd = [esb, "src/ear/generator.ts", "src/ear/levels.ts", "--bundle", "--platform=node", "--format=cjs", "--outfile=" + OUT]
        # one bundle exporting both: use a tiny entry file instead
    entry = os.path.join(tempfile.mkdtemp(), "entry.ts")
    with open(entry, "w") as f:
        f.write("export * from '%s/src/ear/theory';export * from '%s/src/ear/levels';export * from '%s/src/ear/generator';export * from '%s/src/ear/types';\n" % (ROOT, ROOT, ROOT, ROOT))
    if os.path.exists(esb):
        subprocess.run([esb, entry, "--bundle", "--platform=node", "--format=cjs", "--outfile=" + OUT], cwd=ROOT, check=True, timeout=120, capture_output=True)
        return
    # Fallback (esbuild not installed): compile with tsc to CommonJS in a temp dir and re-export from there.
    d = tempfile.mkdtemp()
    subprocess.run([os.path.join(BIN, "tsc"), "--ignoreConfig", "--outDir", d, "--module", "commonjs", "--target", "es2020", "--skipLibCheck",
                    "--rootDir", os.path.join(ROOT, "src", "ear"),
                    *[os.path.join(ROOT, "src", "ear", n) for n in ("theory.ts", "levels.ts", "generator.ts", "types.ts")]],
                   check=True, timeout=180, capture_output=True)
    with open(OUT, "w") as f:
        f.write("module.exports = Object.assign({}, require('%s/theory.js'), require('%s/levels.js'), require('%s/generator.js'), require('%s/types.js'));\n" % (d, d, d, d))


NODE = r"""
const E = require('/tmp/ear_theory.cjs');
const results = [];
const ok = (name, cond, detail) => results.push({ name, ok: !!cond, detail: cond ? '' : String(detail === undefined ? '' : detail) });
const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LET = 'CDEFGAB';
const settings = (o) => Object.assign({ exerciseCount: 10, tempoBpm: 72, instrument: 'piano', intervalPlay: 'ascending', chordPlay: 'block',
  inversions: false, register: 'middle', sameKeyChance: 0.33, wheelLabels: 'short', autoAdvance: false, vibrate: true, hideSheet: false }, o || {});
const gen = (section, ids, o, seed) => E.createGenerator({ section, itemIds: ids, settings: settings(o), seed: seed === undefined ? 1 : seed });
const allIds = (sec) => E.itemsFor(sec).map((i) => i.id);

// ---- item definitions
const ivIds = ['m2','M2','m3','M3','P4','TT','P5','m6','M6','m7','M7','P8','m9','M9'];
ok('intervals: 14 items in order', JSON.stringify(allIds('intervals')) === JSON.stringify(ivIds), allIds('intervals'));
ok('intervals: semitones [0,1..14]', E.itemsFor('intervals').every((it, k) => JSON.stringify(it.semitones) === JSON.stringify([0, k + 1])), '');
const names = ['Minor 2nd','Major 2nd','Minor 3rd','Major 3rd','Perfect 4th','Tritone','Perfect 5th','Minor 6th','Major 6th','Minor 7th','Major 7th','Octave','Minor 9th','Major 9th'];
ok('intervals: names', E.itemsFor('intervals').every((it, k) => it.name === names[k]), '');
ok('intervals: TT and P8 short labels', E.getItem('TT').short === 'TT' && E.getItem('P8').short === 'P8', '');
const chords = { maj: [0,4,7], min: [0,3,7], dim: [0,3,6], aug: [0,4,8], sus2: [0,2,7], sus4: [0,5,7], maj7: [0,4,7,11], dom7: [0,4,7,10], min7: [0,3,7,10], m7b5: [0,3,6,10], dim7: [0,3,6,9], mMaj7: [0,3,7,11] };
ok('chords: 12 items', allIds('chords').length === 12, allIds('chords'));
ok('chords: stacks', Object.entries(chords).every(([id, s]) => JSON.stringify(E.getItem(id).semitones) === JSON.stringify(s)), '');
ok('chords: m7b5 name/short', E.getItem('m7b5').name === 'Half-diminished 7th' && E.getItem('m7b5').short === 'ø7', '');
ok('items: unique ids, colorSlot 0..7, sections', new Set(E.ITEMS.map((i) => i.id)).size === 26 && E.ITEMS.every((i) => i.colorSlot >= 0 && i.colorSlot <= 7 && Number.isInteger(i.colorSlot)), '');
ok('getItem unknown -> undefined', E.getItem('nope') === undefined, '');

// ---- levels
const counts = { intervals: [3,5,9,11,14,14], chords: [2,3,4,6,6,12] };
for (const sec of ['intervals', 'chords']) {
  const lv = E.levelsFor(sec);
  ok(sec + ': 6 levels with ids', lv.length === 6 && lv.every((l, k) => l.id === sec + '-' + (k + 1)), lv.map((l) => l.id));
  ok(sec + ': item counts', JSON.stringify(lv.map((l) => l.itemIds.length)) === JSON.stringify(counts[sec]), lv.map((l) => l.itemIds.length));
  const canon = allIds(sec);
  ok(sec + ': canonical order everywhere', lv.every((l) => JSON.stringify(l.itemIds) === JSON.stringify(canon.filter((i) => l.itemIds.includes(i)))), '');
  ok(sec + ': blurbs/titles non-empty', lv.every((l) => l.title && l.blurb && l.section === sec), '');
  ok(sec + ': getLevel', lv.every((l) => E.getLevel(l.id) === l), '');
  // wheel neighbours (cyclic) have different colour slots on every level
  const bad = [];
  for (const l of lv) l.itemIds.forEach((id, k) => { const nx = l.itemIds[(k + 1) % l.itemIds.length]; if (l.itemIds.length > 1 && E.getItem(id).colorSlot === E.getItem(nx).colorSlot) bad.push(l.id + ':' + id + '/' + nx); });
  ok(sec + ': neighbouring wedges differ in colorSlot', !bad.length, bad);
}
ok('SECTIONS', E.SECTIONS.length === 2 && E.SECTIONS[0].id === 'intervals' && E.SECTIONS[1].id === 'chords' && E.SECTIONS.every((s) => s.title && s.blurb), '');
ok('level contents intervals-1', JSON.stringify(E.getLevel('intervals-1').itemIds) === JSON.stringify(['m3','M3','P8']), E.getLevel('intervals-1').itemIds);
ok('level contents intervals-2', JSON.stringify(E.getLevel('intervals-2').itemIds) === JSON.stringify(['m3','M3','P4','P5','P8']), '');
ok('level contents chords-5 (sevenths only)', JSON.stringify(E.getLevel('chords-5').itemIds) === JSON.stringify(['maj7','dom7','min7','m7b5','dim7','mMaj7']), '');
ok('level contents chords-4', JSON.stringify(E.getLevel('chords-4').itemIds) === JSON.stringify(['maj','min','dim','aug','sus2','sus4']), '');
ok('level contents chords-2 (three sevenths)', JSON.stringify(E.getLevel('chords-2').itemIds) === JSON.stringify(['maj7','dom7','min7']), '');
const cu = E.customLevel('chords', ['dom7', 'maj', 'dim', 'maj']);
ok('customLevel: sorted, custom flag, CUSTOM_ID', JSON.stringify(cu.itemIds) === JSON.stringify(['maj','dim','dom7']) && cu.custom === true && cu.id === E.CUSTOM_ID && cu.section === 'chords', cu);
ok('exerciseKey custom', E.exerciseKey(cu) === 'chords:custom:maj,dim,dom7', E.exerciseKey(cu));
ok('exerciseKey custom intervals unsorted input', E.exerciseKey(E.customLevel('intervals', ['P5', 'M3', 'm3'])) === 'intervals:custom:m3,M3,P5', '');
ok('exerciseKey built-in', E.exerciseKey(E.getLevel('intervals-3')) === 'intervals:3' && E.exerciseKey(E.getLevel('chords-6')) === 'chords:6', '');

// ---- spelling: every item x tonic
const LETTERS = { m2:1,M2:1,m3:2,M3:2,P4:[3],TT:[3,4],P5:4,m6:5,M6:5,m7:6,M7:6,P8:7,m9:8,M9:8 };
const CH_LET = { maj:[0,2,4],min:[0,2,4],dim:[0,2,4],aug:[0,2,4],sus2:[0,1,4],sus4:[0,3,4],maj7:[0,2,4,6],dom7:[0,2,4,6],min7:[0,2,4,6],m7b5:[0,2,4,6],dim7:[0,2,4,6],mMaj7:[0,2,4,6] };
const spellErrs = { midi: [], letters: [], dbl: [], tonic: [], oct: [] };
const doubles = [];
for (const it of E.ITEMS) for (let pc = 0; pc < 12; pc++) {
  const sp = E.chooseSpelling(it, pc);
  const root = 60 + pc;
  const notes = E.buildNotes(sp, root);
  const tag = it.id + '@' + pc;
  if (sp.tonic.pc !== pc) spellErrs.tonic.push(tag);
  notes.forEach((n, k) => {
    if (n.midi !== 12 * (n.octave + 1) + STEP_PC[n.step] + n.alter) spellErrs.midi.push(tag);
    if (n.midi !== root + it.semitones[k]) spellErrs.midi.push(tag + ' semis');
    if (Math.abs(n.alter) > 1) doubles.push(tag);
  });
  const l0 = LET.indexOf(notes[0].step);
  const dist = notes.map((n) => (LET.indexOf(n.step) - l0 + 7) % 7 + 7 * 0);
  if (it.section === 'intervals') {
    const want = [].concat(LETTERS[it.id]);
    const d = ((LET.indexOf(notes[1].step) - l0 + 7) % 7);
    const wantD = want.map((w) => w % 7);
    if (!wantD.includes(d)) spellErrs.letters.push(tag + ' got ' + d);
    if (it.id === 'TT') { /* aug 4th or dim 5th chosen */ }
  } else {
    const got = notes.map((n) => (LET.indexOf(n.step) - l0 + 7) % 7);
    const want = CH_LET[it.id].map((w) => w % 7);
    if (JSON.stringify(got) !== JSON.stringify(want)) spellErrs.letters.push(tag + ' got ' + got);
  }
}
ok('spelling: midi == 12*(oct+1)+stepPc+alter and semitones, all items x 12 tonics', !spellErrs.midi.length, spellErrs.midi.slice(0, 5));
ok('spelling: letter distances correct, all items x 12 tonics', !spellErrs.letters.length, spellErrs.letters.slice(0, 5));
ok('spelling: tonic spelling pitch class', !spellErrs.tonic.length, spellErrs.tonic.slice(0, 5));
ok('spelling: no double accidentals anywhere', !doubles.length, doubles);
// exact spelling spot checks
const fmt = (id, pc, inv) => E.buildNotes(E.chooseSpelling(E.getItem(id), pc), 60 + pc, inv || 0).map(E.formatNote).join(' ');
const eq = (name, got, want) => ok('spell ' + name + ' = ' + want, got === want, got);
eq('m3 on C', fmt('m3', 0), 'C5 E♭5'.replace(/5/g, '4'));
eq('M3 on F#', fmt('M3', 6), 'F♯4 A♯4');
eq('dim on C', fmt('dim', 0), 'C4 E♭4 G♭4');
eq('dim7 on C (B# tonic)', fmt('dim7', 0), 'B♯3 D♯4 F♯4 A4');
eq('dim7 on A', fmt('dim7', 9), 'A4 C5 E♭5 G♭5');
eq('sus2 on D', fmt('sus2', 2), 'D4 E4 A4');
eq('sus4 on E', fmt('sus4', 4), 'E4 A4 B4');
eq('aug on B', fmt('aug', 11), 'C♭5 E♭5 G5');
eq('M9 on C', fmt('M9', 0), 'C4 D5');
eq('m9 on C', fmt('m9', 0), 'C4 D♭5');
eq('P8 on E♭', fmt('P8', 3), 'E♭4 E♭5');
eq('TT on C = aug 4th', fmt('TT', 0), 'C4 F♯4');
eq('TT on F# = dim 5th', fmt('TT', 6), 'F♯4 C5');
eq('TT on D♭ = aug 4th', fmt('TT', 1), 'D♭4 G4');
eq('m7b5 on B', fmt('m7b5', 11), 'B4 D5 F5 A5');
eq('maj7 on F# (E# allowed)', fmt('maj7', 6), 'F♯4 A♯4 C♯5 E♯5');
eq('dom7 on B♭', fmt('dom7', 10), 'B♭4 D5 F5 A♭5');
eq('dom7 1st inversion on C', fmt('dom7', 0, 1), 'E4 G4 B♭4 C5');
eq('maj 2nd inversion on A♭', fmt('maj', 8, 2), 'E♭5 A♭5 C6');
ok('formatNote glyphs', E.formatNote({ step: 'E', alter: -1, octave: 4, midi: 63 }) === 'E♭4' && E.formatNote({ step: 'F', alter: 1, octave: 3, midi: 54 }) === 'F♯3' && E.formatNote({ step: 'C', alter: 0, octave: 4, midi: 60 }) === 'C4', '');

// ---- generator: determinism
const sig = (g, n) => Array.from({ length: n }, () => JSON.stringify(g.next()));
ok('generator: same seed -> same questions', JSON.stringify(sig(gen('intervals', allIds('intervals'), { intervalPlay: 'mixed' }, 42), 60)) === JSON.stringify(sig(gen('intervals', allIds('intervals'), { intervalPlay: 'mixed' }, 42), 60)), '');
ok('generator: different seed -> different questions', JSON.stringify(sig(gen('intervals', allIds('intervals'), {}, 1), 30)) !== JSON.stringify(sig(gen('intervals', allIds('intervals'), {}, 2), 30)), '');
{
  const qs = Array.from({ length: 5 }, () => 0); void qs;
  const g = gen('chords', ['maj', 'min'], {}, 7); const a = g.next(), b = g.next();
  ok('generator: index counts from 0, keyName spelled', a.index === 0 && b.index === 1 && typeof a.keyName === 'string' && a.keyName.length > 0 && a.section === 'chords', a);
  const rngG = E.createGenerator({ section: 'intervals', itemIds: ['m3'], settings: settings(), rng: () => 0.5 });
  ok('generator: accepts rng', rngG.next().itemId === 'm3', '');
}

// ---- key memory statistics
{
  const g = gen('intervals', allIds('intervals'), {}, 12345);
  const N = 6000; let same = 0; let prev = null; const others = new Array(12).fill(0); const first = new Array(12).fill(0);
  for (let i = 0; i < N; i++) {
    const q = g.next();
    if (prev !== null) { if (q.keyTonic === prev) same++; else others[q.keyTonic]++; }
    prev = q.keyTonic; first[q.keyTonic]++;
  }
  const f = same / (N - 1);
  ok('key memory: same-key frequency 0.33 +- 0.03 (got ' + f.toFixed(3) + ')', Math.abs(f - 0.33) <= 0.03, f);
  const tot = others.reduce((a, b) => a + b, 0), mean = tot / 12;
  ok('key memory: other tonics roughly uniform', others.every((c) => Math.abs(c - mean) / mean < 0.2), others);
  ok('key memory: all 12 tonics overall', first.every((c) => c > 0), first);
  // transition uniformity: from tonic 0, the other 11 are about uniform, and never "same" via the other branch
  const g2 = gen('intervals', allIds('intervals'), { sameKeyChance: 0 }, 5); let rep = 0, p = null;
  for (let i = 0; i < 2000; i++) { const q = g2.next(); if (q.keyTonic === p) rep++; p = q.keyTonic; }
  ok('key memory: sameKeyChance 0 never repeats', rep === 0, rep);
  const g3 = gen('intervals', allIds('intervals'), { sameKeyChance: 1 }, 5); const t0 = g3.next().keyTonic; let allSame = true;
  for (let i = 0; i < 200; i++) if (g3.next().keyTonic !== t0) allSame = false;
  ok('key memory: sameKeyChance 1 always repeats', allSame, '');
  const gf = Array.from({ length: 6000 }, (_, i) => gen('intervals', ['m3'], {}, i).next().keyTonic); const fc = new Array(12).fill(0); gf.forEach((t) => fc[t]++);
  ok('key memory: first question uniform', fc.every((c) => Math.abs(c - 500) < 100), fc);
}

// ---- bag fairness / never 3 in a row
for (const [sec, n] of [['intervals', 14], ['intervals', 3], ['chords', 6], ['chords', 2], ['chords', 12], ['intervals', 5]]) {
  const ids = allIds(sec).slice(0, n);
  const g = gen(sec, ids, {}, 99 + n); const seq = Array.from({ length: n * 40 }, () => g.next().itemId);
  const cnt = {}; ids.forEach((i) => (cnt[i] = 0)); seq.forEach((i) => cnt[i]++);
  ok('bag: ' + sec + ' x' + n + ' equal frequency', Object.values(cnt).every((c) => c === 40), cnt);
  let maxRun = 1, run = 1, adj = 0;
  for (let i = 1; i < seq.length; i++) { if (seq[i] === seq[i - 1]) { run++; adj++; } else run = 1; maxRun = Math.max(maxRun, run); }
  ok('bag: ' + sec + ' x' + n + ' never 3 in a row', maxRun <= 2, maxRun);
  if (n >= 3) ok('bag: ' + sec + ' x' + n + ' no immediate repeat', adj === 0, adj);
  // after any prefix, counts differ by at most 1
  const c2 = {}; ids.forEach((i) => (c2[i] = 0)); let fair = true;
  seq.forEach((i) => { c2[i]++; const v = Object.values(c2); if (Math.max(...v) - Math.min(...v) > 1) fair = false; });
  ok('bag: ' + sec + ' x' + n + ' prefix counts within 1', fair, '');
}
{
  const g = gen('chords', ['maj'], {}, 1); const r = Array.from({ length: 5 }, () => g.next().itemId);
  ok('bag: single item works', r.every((x) => x === 'maj'), r);
}

// ---- register
const WIN = { low: [55, 65], middle: [60, 71], high: [67, 77] };
for (const reg of ['low', 'middle', 'high']) {
  const probs = [];
  for (const [sec, play, extra] of [['intervals', 'ascending'], ['intervals', 'descending'], ['intervals', 'together'], ['intervals', 'mixed'], ['chords', 'block'], ['chords', 'arpeggio'], ['chords', 'both'], ['chords', 'block', { inversions: true }]]) {
    const o = Object.assign(sec === 'intervals' ? { intervalPlay: play } : { chordPlay: play }, { register: reg }, extra || {});
    const g = gen(sec, allIds(sec), o, 3);
    let minAll = 999, maxAll = 0;
    for (let i = 0; i < 600; i++) {
      const q = g.next(); const ms = q.notes.map((n) => n.midi);
      const lo = Math.min(...ms), hi = Math.max(...ms);
      minAll = Math.min(minAll, lo); maxAll = Math.max(maxAll, hi);
      // octaves/ninths cannot sit at the top of the high window without exceeding MIDI 88, so they may start lower
      const ninth = ['P8', 'm9', 'M9'].includes(q.itemId);
      if ((lo < WIN[reg][0] - 1 || lo > WIN[reg][1] + 1) && !(ninth && reg === 'high' && lo >= WIN[reg][0] - 5)) probs.push(sec + play + ' lowest ' + lo);
      if (hi > 88) probs.push(sec + play + ' highest ' + hi);
      if (lo < 53) probs.push('too low ' + lo);
    }
  }
  ok('register ' + reg + ': lowest note in window (+-1 only where a pitch class is missing), highest <= 88', !probs.length, probs.slice(0, 5));
  // strictly inside the window, except F#/G♭ (window has no such pitch class) and ninths in the high window (88 limit)
  const g = gen('intervals', allIds('intervals'), { register: reg }, 11); let outside = 0;
  for (let i = 0; i < 2000; i++) { const q = g.next(); const lo = Math.min(...q.notes.map((x) => x.midi));
    if ((lo < WIN[reg][0] || lo > WIN[reg][1]) && q.keyTonic !== 6 && !(reg === 'high' && ['P8', 'm9', 'M9'].includes(q.itemId))) outside++; }
  ok('register ' + reg + ': strictly inside window except F#/G♭ and high octaves/ninths', outside === 0, outside);
  const g5 = gen('intervals', allIds('intervals'), { register: reg }, 21); const los = new Set();
  for (let i = 0; i < 1500; i++) los.add(Math.min(...g5.next().notes.map((x) => x.midi)));
  ok('register ' + reg + ': octave actually varies where window allows', reg === 'low' ? los.size >= 10 : los.size >= 11, [...los]);
}
{
  // low register: a chord's root keeps its octave consistent with the pitch class
  const g = gen('chords', allIds('chords'), { register: 'low', inversions: true }, 31); let bad = 0;
  for (let i = 0; i < 500; i++) { const q = g.next(); const lo = Math.min(...q.notes.map((n) => n.midi)); if (lo < 54 || lo > 66) bad++; }
  ok('register low with inversions: lowest note within window +-1', bad === 0, bad);
}

// ---- play styles & notes vs semitones
function checkNotes(q) {
  const it = E.getItem(q.itemId); const ms = q.notes.map((n) => n.midi); const asc = ms.slice().sort((a, b) => a - b);
  const inv = q.inversion;
  const n = it.semitones.length;
  if (q.notes.length !== n) return 'count';
  if (q.notes.some((x) => x.midi !== 12 * (x.octave + 1) + STEP_PC[x.step] + x.alter)) return 'midi/spelling';
  if (q.notes.some((x) => Math.abs(x.alter) > 1)) return 'double accidental';
  if (inv === 0) { const lo = asc[0]; if (JSON.stringify(asc.map((m) => m - lo)) !== JSON.stringify(it.semitones)) return 'semitones ' + asc; }
  else {
    const root = asc.map((m, k) => m); void root;
    // pitch classes must equal root pcs of the stack
    const pcs = asc.map((m) => m % 12).sort((a, b) => a - b); const want = it.semitones.map((s) => (q.keyTonic + s) % 12).sort((a, b) => a - b);
    if (JSON.stringify(pcs) !== JSON.stringify(want)) return 'inversion pcs';
    // bass is the inv-th chord tone
    if (asc[0] % 12 !== (q.keyTonic + it.semitones[inv]) % 12) return 'bass';
    // stack within an octave of span for triads/sevenths: top - bottom < 12 when inverted
    if (asc[n - 1] - asc[0] >= 12 + 0 && inv > 0 && asc[n - 1] - asc[0] > 12) return 'span';
  }
  return '';
}
{
  const bad = [];
  for (const [sec, play] of [['intervals', 'mixed'], ['chords', 'both']]) {
    const g = gen(sec, allIds(sec), sec === 'intervals' ? { intervalPlay: play } : { chordPlay: play }, 8);
    for (let i = 0; i < 1500; i++) { const e = checkNotes(g.next()); if (e) bad.push(sec + ': ' + e); }
  }
  ok('notes match semitones / spelling consistent (root position)', !bad.length, bad.slice(0, 3));
}
{
  const styles = { ascending: 0, descending: 0, together: 0 };
  const g = gen('intervals', allIds('intervals'), { intervalPlay: 'mixed' }, 17); let orderBad = 0;
  for (let i = 0; i < 900; i++) { const q = g.next(); styles[q.style]++; const [a, b] = q.notes.map((n) => n.midi);
    if (q.style === 'descending' ? a < b : a > b) orderBad++; if (q.inversion !== 0) orderBad++; }
  ok('intervals mixed: all three styles ~equal', Object.values(styles).every((c) => c > 230 && c < 370), styles);
  ok('intervals: descending highest first, others low->high', orderBad === 0, orderBad);
  for (const [p, st] of [['ascending', 'ascending'], ['descending', 'descending'], ['together', 'together']]) {
    const q = gen('intervals', ['M3'], { intervalPlay: p }, 1).next(); ok('intervals style ' + p, q.style === st, q.style);
  }
  const cs = ['block', 'arpeggio', 'both'].map((c) => gen('chords', ['maj'], { chordPlay: c }, 1).next().style);
  ok('chord styles block/arpeggio/arpeggio+block', JSON.stringify(cs) === JSON.stringify(['block', 'arpeggio', 'arpeggio+block']), cs);
  const qa = gen('chords', allIds('chords'), { chordPlay: 'arpeggio' }, 2); let asc = true;
  for (let i = 0; i < 100; i++) { const m = qa.next().notes.map((n) => n.midi); if (m.some((v, k) => k && v <= m[k - 1])) asc = false; }
  ok('arpeggio notes low->high', asc, '');
}

// ---- inversions
{
  const g0 = gen('chords', allIds('chords'), { inversions: false }, 4); let any = false;
  for (let i = 0; i < 300; i++) if (g0.next().inversion !== 0) any = true;
  ok('inversions off -> always root position', !any, '');
  const g = gen('chords', allIds('chords'), { inversions: true }, 4); const seen = {}; const bad = [];
  for (let i = 0; i < 2400; i++) {
    const q = g.next(); const n = E.getItem(q.itemId).semitones.length;
    const k = q.itemId + ':' + q.inversion; seen[k] = (seen[k] || 0) + 1;
    if (q.inversion < 0 || q.inversion >= n) bad.push('range ' + k);
    const e = checkNotes(q); if (e) bad.push(e + ' ' + k);
    const ms = q.notes.map((x) => x.midi); if (ms.some((m, j) => j && m <= ms[j - 1])) bad.push('order');
  }
  ok('inversions: triads 0..2, sevenths 0..3, all appear, notes consistent', !bad.length && ['maj:2', 'dom7:3', 'maj7:0', 'sus4:1'].every((k) => seen[k] > 10) && !seen['maj:3'] && !seen['maj:undefined'], [bad.slice(0, 3), Object.keys(seen).length]);
  // inverted spelling: same letters as root position
  let sp = 0; const g2 = gen('chords', ['dom7'], { inversions: true }, 6);
  for (let i = 0; i < 200; i++) { const q = g2.next(); const letters = q.notes.map((n) => n.step).sort().join(''); const root = E.buildNotes(E.chooseSpelling(E.getItem('dom7'), q.keyTonic), 60 + q.keyTonic).map((n) => n.step).sort().join(''); if (letters !== root) sp++; }
  ok('inversions: spelling identical to root position', sp === 0, sp);
}

// ---- captions
{
  const mk = (o) => Object.assign({ index: 0, section: 'intervals', itemId: 'm3', keyTonic: 0, keyName: 'C', notes: [], style: 'ascending', inversion: 0 }, o);
  const eqc = (q, w) => ok('caption: ' + w, E.describeQuestion(q) === w, E.describeQuestion(q));
  eqc(mk({}), 'Minor 3rd · up');
  eqc(mk({ itemId: 'M3', style: 'descending' }), 'Major 3rd · down');
  eqc(mk({ itemId: 'P5', style: 'together' }), 'Perfect 5th · together');
  eqc(mk({ section: 'chords', itemId: 'min', keyName: 'F♯', style: 'arpeggio+block' }), 'F♯ minor · arpeggio then block');
  eqc(mk({ section: 'chords', itemId: 'dom7', keyName: 'C', style: 'block', inversion: 1 }), 'C dominant 7th · 1st inversion');
  eqc(mk({ section: 'chords', itemId: 'maj', keyName: 'B♭', style: 'block' }), 'B♭ major');
  ok('answerName', E.answerName('TT') === 'Tritone' && E.answerName('m7b5') === 'Half-diminished 7th' && E.answerName('zzz') === 'zzz', '');
}
console.log(JSON.stringify(results));
"""


def main():
    build()
    r = subprocess.run(["node", "-e", NODE], capture_output=True, text=True, timeout=300)
    if r.returncode != 0:
        print("FAIL: node script crashed\n" + r.stderr[-2000:])
        sys.exit(1)
    results = json.loads(r.stdout.strip().splitlines()[-1])
    failed = 0
    for x in results:
        if x["ok"]:
            print("PASS:", x["name"])
        else:
            failed += 1
            print("FAIL:", x["name"], "-", x["detail"][:300])
    print("%d/%d passed" % (len(results) - failed, len(results)))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
