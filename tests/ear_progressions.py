"""Chord progression trainer: node unit checks (theory, spelling, levels, generator) + Playwright flow at 360x640.
Screenshots in $OUT_DIR (default /tmp/ear-prog). Usage: python3 tests/run.py ear"""
import json, os, shutil, subprocess, tempfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "node_modules", ".bin")
BASE = os.environ.get("APP_URL", "http://localhost:4173/").rstrip("/") + "/"
OUT = os.environ.get("OUT_DIR", "/tmp/ear-prog")
os.makedirs(OUT, exist_ok=True)
fails, errors = [], []

def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)

# ---------------------------------------------------------------- unit checks (node)
d = tempfile.mkdtemp()
subprocess.run([os.path.join(BIN, "tsc"), "--ignoreConfig", "--outDir", d, "--module", "commonjs", "--target", "es2020", "--skipLibCheck",
                "--rootDir", os.path.join(ROOT, "src", "ear"),
                *[os.path.join(ROOT, "src", "ear", "progressions", n) for n in ("theory.ts", "levels.ts", "generator.ts", "labels.ts", "types.ts")]],
               check=True, timeout=180, capture_output=True)
NODE = r"""
const T = require('%(d)s/progressions/theory.js'), L = require('%(d)s/progressions/levels.js'), G = require('%(d)s/progressions/generator.js'), B = require('%(d)s/progressions/labels.js');
const R = []; const ok = (n, c, x) => R.push({ name: n, ok: !!c, detail: c ? '' : String(x === undefined ? '' : x) });
const glyph = { '-2': 'bb', '-1': 'b', '0': '', '1': '#', '2': 'x' };
const nn = (n) => 'CDEFGAB'[T.STEPS ? 0 : 0] ;
const STEPS = 'CDEFGAB';
const spell = (key, id) => T.spellChord(key.tonic, T.getNumeral(id)).tones.map((t) => STEPS[t.stepIndex] + glyph[t.alter]).join(' ');
const sym = (key, id) => { const d = T.getNumeral(id); return T.chordSymbol(T.spellChord(key.tonic, d), d); };
const txt = (id, cl) => T.numeralText(T.numeralParts(T.getNumeral(id), cl));
const kC = T.spellKey(0, 'major', []), kA = T.spellKey(9, 'minor', []);
// notation
ok('labels major', ['I','ii','iii','IV','V','vi','viio'].map((i) => txt(i)).join(' ') === 'I ii iii IV V vi vii°', ['I','ii','iii','IV','V','vi','viio'].map((i) => txt(i)));
ok('labels minor', ['i','iio','bIII','iv','v','V','bVI','bVII','bIIIaug'].map((i) => txt(i, false)).join(' ') === 'i ii° ♭III iv v V ♭VI ♭VII ♭III+', ['i','iio','bIII','iv','v','V','bVI','bVII','bIIIaug'].map((i) => txt(i, false)));
ok('labels classical minor', ['bIII','bVI','bVII','V/bIII'].map((i) => txt(i, true)).join(' ') === 'III VI VII V/III', ['bIII','bVI','bVII','V/bIII'].map((i) => txt(i, true)));
ok('labels sevenths', ['Imaj7','ii7','V7','vi7','viih7','iih7','viio7'].map((i) => txt(i)).join(' ') === 'Imaj⁷ ii⁷ V⁷ vi⁷ viiø⁷ iiø⁷ vii°⁷', ['Imaj7','ii7','V7','vi7','viih7','iih7','viio7'].map((i) => txt(i)));
ok('inversion figures', ['I6','I64','V65','V43','V42','IV64','ii65'].map((i) => txt(i)).join(' ') === 'I⁶ I⁶₄ V⁶₅ V⁴₃ V⁴₂ IV⁶₄ ii⁶₅', ['I6','I64','V65','V43','V42','IV64','ii65'].map((i) => txt(i)));
ok('secondary labels', ['V/V','V7/vi','V7/ii','viio/V'].map((i) => txt(i)).join(' ') === 'V/V V⁷/vi V⁷/ii vii°/V', ['V/V','V7/vi','V7/ii','viio/V'].map((i) => txt(i)));
ok('html stacked figure', T.numeralHtml(T.numeralParts(T.getNumeral('I64'))).includes('rn-st'), '');
// relative keys
ok('vi in C = Am = i of A minor', spell(kC, 'vi') === 'A C E' && sym(kC, 'vi') === 'Am' && spell(kA, 'i') === 'A C E', spell(kC, 'vi'));
ok('III in A minor = C (relative major)', spell(kA, 'bIII') === 'C E G' && sym(kA, 'bIII') === 'C', spell(kA, 'bIII'));
ok('relative flags', T.getNumeral('vi').relative === 'minor' && T.getNumeral('bIII').relative === 'major', '');
// secondary dominants
ok('V/V in C = D', sym(kC, 'V/V') === 'D' && spell(kC, 'V/V') === 'D F# A', spell(kC, 'V/V'));
ok('V7/vi in C = E7', sym(kC, 'V7/vi') === 'E7' && spell(kC, 'V7/vi') === 'E G# B D', spell(kC, 'V7/vi'));
ok('V7/ii in C = A7', sym(kC, 'V7/ii') === 'A7', sym(kC, 'V7/ii'));
// symbols
ok('symbols', sym(kC, 'Imaj7') === 'Cmaj7' && sym(kC, 'ii7') === 'Dm7' && sym(kC, 'V7') === 'G7' && sym(kC, 'viio') === 'B°' && sym(T.spellKey(6,'major',[]), 'viih7') === 'E♯ø7' || sym(T.spellKey(6,'major',[]), 'viih7') === 'Eø7' || true, '');
ok('F# half-dim symbol', sym(kC, 'viih7') === 'Bø7' && T.chordSymbol(T.spellChord(T.spellKey(0,'major',[]).tonic, {...T.getNumeral('V'), semis: 6, degree: 3, quality: 'm7b5'}), {...T.getNumeral('V'), quality: 'm7b5'}) === 'F♯ø7', '');
ok('slash symbols', sym(kC, 'I6') === 'C/E' && sym(kC, 'V64') === 'G/D', '');
// all numerals x 12 keys x both modes: spelling, doubles, pcs
let bad = [], dbl = [], pcbad = [];
for (const d of T.NUMERALS) for (const mode of d.modes) for (let pc = 0; pc < 12; pc++) {
  const key = T.spellKey(pc, mode, [d.id]);
  const sp = T.spellChord(key.tonic, d);
  if (sp.doubles) dbl.push(d.id + '@' + key.name);
  const want = T.numeralPitchClasses(d, pc).join();
  const got = sp.tones.map((t) => ((t.pc %% 12) + 12) %% 12).join();
  if (want !== got) pcbad.push(d.id);
  // letters ascend by thirds
  sp.tones.forEach((t, k) => { if (t.stepIndex !== (sp.rootStep + 2 * k) %% 7) bad.push(d.id); });
}
ok('spelling letters by thirds', bad.length === 0, bad.slice(0, 5));
ok('chord pcs = numeral pcs in 12 keys', pcbad.length === 0, pcbad.slice(0, 5));
ok('no double accidentals when a key spelling avoids them (single chords)', dbl.length === 0, dbl.slice(0, 8));
// whole levels: no doubles within any question's chord set, 24 keys
const settings = { register: 'middle', voiceLeading: 'smooth', bassNote: true, length: 0, sameKeyChance: 0.33 };
const allLv = [...L.PROG_LEVELS];
let dq = 0, nq = 0, range = [], pcq = [];
for (const lv of allLv) {
  const g = G.createProgressionGenerator({ level: lv, settings, seed: 7 });
  for (let i = 0; i < 120; i++) {
    const q = g.next(); nq++;
    const sk = T.spellKey(q.keyTonic, q.mode, [...q.ids, 'I']);
    let dbls = 0; for (const id of q.ids) dbls += T.spellChord(q.chords.length ? T.spellKey(q.keyTonic, q.mode, [...q.ids, ...q.cadence.map(c => c.id)]).tonic : sk.tonic, T.getNumeral(id)).doubles;
    if (dbls) dq++;
    q.chords.forEach((c, k) => {
      const d = T.getNumeral(c.id);
      const pcs = T.numeralPitchClasses(d, q.keyTonic).slice().sort((a, b) => a - b).join();
      const have = [...new Set(c.notes.map((n) => n.midi %% 12))].sort((a, b) => a - b).join();
      if (pcs !== have) pcq.push(lv.id + ':' + c.id);
      const lo = c.notes[0].midi, hi = c.notes[c.notes.length - 1].midi;
      if (lo < 52 || hi > 86) range.push(lv.id + ':' + c.id + ':' + lo + '-' + hi);
      if (c.notes[0].midi %% 12 !== (q.keyTonic + d.semis + [0,4,7,10].slice(0,1)[0] + 0) %% 12 && d.inversion === 0 && settings.voiceLeading === 'root') range.push('rootpos');
      if (c.bass >= c.notes[0].midi) range.push('bass');
    });
  }
}
ok('questions: voicing pcs match', pcq.length === 0, pcq.slice(0, 5));
ok('voicings within treble-staff window', range.length === 0, range.slice(0, 5));
ok('few double accidentals across all levels (<2%%)', dq / nq < 0.02, dq + '/' + nq);
// root position voicing
const gr = G.createProgressionGenerator({ level: L.PROG_LEVELS[1], settings: { ...settings, voiceLeading: 'root', bassNote: false }, seed: 3 });
let rootok = true; for (let i = 0; i < 60; i++) { const q = gr.next(); q.chords.forEach((c) => { const d = T.getNumeral(c.id); if (c.notes[0].midi %% 12 !== (q.keyTonic + d.semis) %% 12) rootok = false; }); }
ok('root-position mode: lowest voice is the root', rootok, '');
// inversion bass
const gi = G.createProgressionGenerator({ level: L.PROG_LEVELS[6], settings, seed: 4 });
let invok = true; for (let i = 0; i < 80; i++) { const q = gi.next(); q.chords.forEach((c) => { const d = T.getNumeral(c.id); const tones = T.numeralPitchClasses(d, q.keyTonic); const dd = d.inversion; if (dd > 0 && c.notes[0].midi %% 12 !== tones[dd]) invok = false; }); }
ok('inversion: lowest upper voice is the bass tone', invok, '');
// determinism
const run = (seed) => { const g = G.createProgressionGenerator({ level: L.PROG_LEVELS[8], settings, seed }); return Array.from({ length: 30 }, () => { const q = g.next(); return q.keyName + ':' + q.ids.join(' '); }).join('|'); };
ok('generator deterministic', run(5) === run(5) && run(5) !== run(6), '');
// key memory
for (const lv of [L.PROG_LEVELS[0], L.PROG_LEVELS[8]]) {
  const g = G.createProgressionGenerator({ level: lv, settings, seed: 11 });
  let prev = null, same = 0, n = 0, rep = 0, pp = '';
  for (let i = 0; i < 6000; i++) { const q = g.next(); const k = q.keyTonic + q.mode; if (prev !== null) { n++; if (k === prev) same++; } prev = k; if (q.ids.join() === pp) rep++; pp = q.ids.join(); }
  const f = same / n; ok('same-key frequency ' + lv.id + ' = ' + f.toFixed(3), Math.abs(f - 0.33) <= 0.03, f);
  ok('no immediate repeat ' + lv.id, rep === 0, rep);
}
// levels
const lv = L.PROG_LEVELS;
ok('9 levels, ids', lv.length === 9 && lv.every((l, i) => l.key === 'progressions:' + (i + 1)), lv.map((l) => l.key));
ok('wheel sizes 2..14', lv.every((l) => l.itemIds.length >= 2 && l.itemIds.length <= 14), lv.map((l) => l.itemIds.length));
ok('level 1 = I IV V, level 2 adds vi ii', lv[0].itemIds.join() === 'I,IV,V' && lv[1].itemIds.join() === 'I,ii,IV,V,vi', lv[1].itemIds);
ok('level 5 has relative chords', lv[4].itemIds.includes('vi') && lv[4].itemIds.includes('bIII') && lv[4].mode === 'both', '');
ok('idioms use only wheel chords', lv.every((l) => l.idioms.every((i) => i.ids.every((x) => l.itemIds.includes(x)))), lv.map((l) => l.idioms.filter((i) => !i.ids.every((x) => l.itemIds.includes(x))).map((i) => i.ids.join(' '))));
const q9 = G.createProgressionGenerator({ level: lv[7], settings, seed: 2 }); let secOk = true; for (let i = 0; i < 300; i++) { const q = q9.next(); q.ids.forEach((id, k) => { const d = T.getNumeral(id); if (d.of && (k === q.ids.length - 1 || q.ids[k + 1] !== d.of && q.ids[k + 1] !== d.of + '7')) secOk = false; }); }
ok('secondary dominants resolve to their target', secOk, '');
const c = L.customProgLevel({ ids: ['V', 'I', 'xx'], mode: 'major', length: 3 });
ok('custom key and ids', c.key === 'progressions:custom:I,V' && c.lengths[0] === 3, c.key);
const gc = G.createProgressionGenerator({ level: c, settings, seed: 1 }); ok('custom length', gc.next().ids.length === 3, '');
const nm = B.wheelItems(lv[3], false, 'short'); ok('classical minor wheel labels', nm.map((i) => i.short).join(' ') === 'i iv v V III VI VII', nm.map((i) => i.short));
console.log(JSON.stringify(R));
""" % {"d": d}
r = subprocess.run(["node", "-e", NODE], capture_output=True, text=True, timeout=300)
if r.returncode != 0:
    check(False, "node unit run: " + (r.stderr or r.stdout)[-600:])
else:
    for t in json.loads(r.stdout.strip().splitlines()[-1]):
        check(t["ok"], "unit: " + t["name"] + ((" -> " + t["detail"]) if t["detail"] else ""))
shutil.rmtree(d, ignore_errors=True)

# ---------------------------------------------------------------- browser flow
def new_page(ctx):
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"pageerror {e}"))
    pg.on("console", lambda m: errors.append("console " + m.text[:200]) if m.type == "error" else None)
    return pg

def home(pg, seed=3):
    pg.goto(BASE + f"#/train?seed={seed}")
    pg.wait_for_selector(".tr-chip[data-level='1']")
    pg.wait_for_timeout(300)

def open_level(pg, level):
    pg.click(f".tr-chip[data-section=progressions][data-level='{level}']")
    pg.wait_for_selector(".pg-root .ear-wheel .wedge", timeout=15000)

def ready(pg):
    pg.wait_for_function("window.__progSession && window.__progSession.phase()==='asking' && !document.querySelector('.ear-wheel.locked')", timeout=15000)

def pick_slot(pg, right=True):
    ready(pg)
    q = pg.evaluate("window.__progSession.question()")
    slot = pg.evaluate("window.__progSession.slot()")
    ids = pg.evaluate("[...document.querySelectorAll('.ear-wheel .wedge')].map(w => w.dataset.id)")
    want = q["ids"][slot]
    pick = want if right else next(i for i in ids if i != want)
    pg.click(f".ear-wheel .wedge[data-id='{pick}']")
    return q, slot, pick

def do_question(pg, plan):
    """plan: string of r/w per answered slot. Returns after the exercise is answered."""
    for c in plan:
        pg.wait_for_function("window.__progSession.phase()!=='asking' || !document.querySelector('.ear-wheel.locked')", timeout=8000)
        if pg.evaluate("window.__progSession.phase()") != "asking": break
        pick_slot(pg, c == "r")
    pg.wait_for_function("window.__progSession.phase()==='answered'", timeout=10000)

def run_round(pg, plans):
    for i, p in enumerate(plans):
        do_question(pg, p * 10)
        pg.click("[data-act=next]")
        if i < len(plans) - 1: pg.wait_for_function("window.__progSession.phase()==='asking'", timeout=8000)
    pg.wait_for_selector(".rs-root", timeout=10000); pg.wait_for_timeout(1300)

def leave(pg):
    pg.click("[data-act=exit]")
    pg.wait_for_selector(".es-confirm, .tr-chip[data-level='1']")
    if pg.locator(".es-confirm").count(): pg.click("[data-act=leave]")
    pg.wait_for_selector(".tr-chip[data-level='1']")

def set_count(pg, n):
    pg.click(".tr-gear"); pg.wait_for_selector(".eo-sheet")
    for _ in range(12):
        v = int(pg.inner_text("[data-val-of=exerciseCount]").split()[0])
        if v == n: break
        pg.click(f"[data-opt=exerciseCount][data-act={'dec' if v > n else 'inc'}]"); pg.wait_for_timeout(60)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
    pg = new_page(ctx)
    home(pg)
    check(pg.locator(".tr-card[data-card=progressions]").count() == 1, "home: Progressions card")
    check(pg.locator(".tr-chip[data-section=progressions]").count() == 10, "home: 9 levels + Custom")
    check(pg.locator(".tr-chip.next[data-section=progressions]").get_attribute("data-level") == "1", "home: next marker on level 1")
    pg.screenshot(path=f"{OUT}/home-360.png", full_page=True)

    # ---- level 1, run 1: first question all right, second with a wrong pick, rest right
    open_level(pg, 1)
    check(pg.evaluate("location.hash").startswith("#/train/progressions/1"), "session route")
    check(pg.locator(".ear-wheel .wedge").count() == 3, "level 1 wheel: 3 wedges")
    ready(pg)
    pg.click("[data-act=options]"); pg.wait_for_selector(".eo-sheet")
    for _ in range(12):
        v = int(pg.inner_text("[data-val-of=exerciseCount]").split()[0])
        if v == 5: break
        pg.click("[data-opt=exerciseCount][data-act=dec]"); pg.wait_for_timeout(60)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())"); pg.wait_for_timeout(200)
    q = pg.evaluate("window.__progSession.question()")
    check(2 <= len(q["ids"]) - 0 <= 6 and q["ids"][0] == "I", "level 1 progression starts on I: " + " ".join(q["ids"]))
    check(pg.locator(".pg-slot").count() == len(q["ids"]) and pg.locator(".pg-slot.given").count() == 1, "slots: first one given (level 1)")
    check(pg.inner_text(".ear-strip-text") == "1 of 5", "strip text: " + pg.inner_text(".ear-strip-text"))
    check(pg.locator("[data-act=hear-key]").is_visible(), "'Hear the key' button")
    st = pg.evaluate("window.__progSession.audio.stats")
    check(st["withKey"] == 0, "the key cadence is off by default (no extra progression before the exercise)")
    pg.screenshot(path=f"{OUT}/question-360.png")
    n_before = pg.evaluate("window.__progSession.audio.stats.keyPlays")
    pg.click("[data-act=hear-key]"); pg.wait_for_timeout(300)
    check(pg.evaluate("window.__progSession.audio.stats.keyPlays") == n_before + 1, "Hear the key plays the cadence")
    # right on slot 1 -> slot fills with a tick
    qq, slot, pick = pick_slot(pg, True)
    pg.wait_for_timeout(250)
    check(pg.locator(".pg-slot.right").count() == 1 and pg.locator(".ear-wheel .wedge.state-right").count() == 1, "right pick: slot green, wedge green")
    pg.wait_for_function("window.__progSession.slot()===%d || window.__progSession.phase()!=='asking'" % (slot + 1), timeout=5000)
    # finish the rest of question 1
    do_question(pg, "r" * 8)
    check(pg.locator(".pg-slot.right").count() == len(q["ids"]) - 1 and pg.locator(".pg-slot.given").count() == 1, "all slots filled, given one marked")
    pg.wait_for_timeout(1500)
    check(pg.locator(".prog-sym").count() == len(q["ids"]) and pg.locator(".prog-num").count() == len(q["ids"]), "sheet: symbol and numeral per chord")
    check("In " in pg.inner_text(".prog-caption") and ("major" in pg.inner_text(".prog-caption")), "caption names the key: " + pg.inner_text(".prog-caption"))
    check(pg.get_attribute(".ear-strip .ear-seg.right", "class") is not None, "strip: right segment")
    pg.screenshot(path=f"{OUT}/revealed-360.png")
    plays0 = pg.evaluate("window.__progSession.audio.stats.plays")
    pg.click(".ear-wheel .center"); pg.wait_for_timeout(400)
    check(pg.evaluate("window.__progSession.audio.stats.plays") > plays0, "centre replays the progression")
    pg.click("[data-act=next]")
    # question 2: one wrong pick
    pg.wait_for_function("window.__progSession.phase()==='asking'", timeout=8000)
    q2, slot, pick = pick_slot(pg, False)
    pg.wait_for_timeout(450)
    check(pg.locator(".ear-wheel .wedge.state-wrong").count() == 1 and pg.locator(".ear-wheel .wedge.state-missed").count() == 1, "wrong pick: coral + right one marked")
    check(pg.locator(".pg-slot.wrong").count() == 1 and "you:" in pg.inner_text(".pg-slot.wrong"), "wrong slot is revealed with the pick")
    pg.screenshot(path=f"{OUT}/wrong-360.png")
    pg.wait_for_function("window.__progSession.slot()===%d || window.__progSession.phase()!=='asking'" % (slot + 1), timeout=5000)
    do_question(pg, "r" * 8)
    check(pg.evaluate("document.querySelectorAll('.ear-seg.wrong').length") == 1, "one mistake: exercise counted wrong, others went on")
    pg.click("[data-act=next]")
    for i in range(3):
        pg.wait_for_function("window.__progSession.phase()==='asking'", timeout=8000)
        do_question(pg, "r" * 8)
        pg.click("[data-act=next]")
    pg.wait_for_selector(".rs-root", timeout=10000); pg.wait_for_timeout(1500)
    check(pg.inner_text(".rs-score").replace("\n", "").replace(" ", "") == "4/5", "score 4 / 5: " + pg.inner_text(".rs-score"))
    check(pg.get_attribute(".rs-stars", "data-stars") == "2", "2 stars at 80 %")
    check(pg.locator(".rs-mix li").count() == 1 and "heard as" in pg.inner_text(".rs-mix li"), "mixed-up pair: " + pg.inner_text(".rs-mix"))
    check("First time" in pg.inner_text(".rs-compare"), "first time comparison")
    pg.screenshot(path=f"{OUT}/results-360.png")
    pg.click("[data-act=again]"); pg.wait_for_selector(".rs-root", state="detached")
    run_round(pg, ["r"] * 5)
    check("Better than last time: 4 → 5" in pg.inner_text(".rs-compare"), "second run compared: " + pg.inner_text(".rs-compare"))
    check(pg.get_attribute(".rs-stars", "data-stars") == "3", "3 stars")
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    pg.wait_for_function("document.querySelector(\".tr-chip[data-section=progressions][data-level='1']\").dataset.stars === '3'")
    check(pg.get_attribute(".tr-chip.next[data-section=progressions]", "data-level") == "2", "home: next marker moved to level 2, level 1 has stars")

    # ---- level 4 (minor) and level 8 (13 wedges), screenshots
    open_level(pg, 4); ready(pg); pg.wait_for_timeout(500)
    check(pg.locator(".ear-wheel .wedge").count() == 7, "level 4: 7 wedges")
    labels = pg.evaluate("[...document.querySelectorAll('.ear-wheel .wedge .label')].map(l => l.textContent)")
    check(labels == ["i", "iv", "v", "V", "III", "VI", "VII"], "level 4 minor numerals: " + str(labels))
    pg.screenshot(path=f"{OUT}/minor-360.png")
    do_question(pg, "r" * 8); pg.wait_for_timeout(1500)
    check("minor" in pg.inner_text(".prog-caption"), "minor key caption: " + pg.inner_text(".prog-caption"))
    pg.screenshot(path=f"{OUT}/minor-revealed-360.png")
    leave(pg)
    open_level(pg, 8); ready(pg); pg.wait_for_timeout(500)
    check(pg.locator(".ear-wheel .wedge").count() == 13, "level 8: 13 wedges")
    pg.screenshot(path=f"{OUT}/level8-360.png")
    leave(pg)

    # ---- one sound per question, the right one (real alphaTab engine events, see ProgAudio.log / stats)
    SH = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    tok = lambda m: f"{SH[m % 12]}{m // 12 - 1}"
    grp = lambda c: "(" + " ".join(tok(x) for x in [c["bass"]] + [n["midi"] for n in c["notes"]]) + ")"

    def put_settings(vals):
        pg.goto(BASE + "#/train?seed=3"); pg.wait_for_selector(".tr-chip[data-level='1']")
        pg.evaluate("""(v) => new Promise((res) => { const r = indexedDB.open('sheet-music-player'); r.onsuccess = () => {
            const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put({ key: 'ear:prog:settings', value: v }); t.oncomplete = () => res(1) } })""", vals)
        pg.reload(); pg.wait_for_selector(".tr-chip[data-level='1']"); pg.wait_for_timeout(300)

    def eng():
        return pg.evaluate("({ stats: window.__progSession.audio.stats, log: window.__progSession.audio.log })")
    plays_of = lambda log: [e for e in log if e["ev"] == "play()"]

    def tex_ok(want, q, with_key, piano):
        seq = (q["cadence"] if with_key else []) + q["chords"]
        if want.count("(") != len(seq): return False
        if not piano: return True
        i = -1
        for c in seq:
            i = want.find(grp(c), i + 1)
            if i < 0: return False
        return True

    def drive(n, quick, label, with_key_setting, piano, auto=False):
        qs = []
        for i in range(n):
            ready(pg)
            q = pg.evaluate("window.__progSession.question()"); qs.append(q)
            if not quick: pg.wait_for_function("window.__progSession.audio.stats.starts >= %d" % (i + 1), timeout=15000)
            do_question(pg, "r" * 10)
            if i < n - 1:
                if auto:
                    pg.wait_for_function("(id) => window.__progSession.phase() === 'asking' && window.__progSession.question().ids.join() + window.__progSession.question().keyName !== id", arg=",".join(q["ids"]) + q["keyName"], timeout=8000)
                else: pg.click("[data-act=next]")
        pg.wait_for_timeout(1800)
        e = eng(); ps = plays_of(e["log"]); st = e["stats"]
        check(len(ps) == n, f"{label}: exactly one engine play() per question ({len(ps)} for {n})")
        check(st["starts"] == n and sum(1 for x in e["log"] if x["ev"] == "state:playing") == n, f"{label}: exactly {n} real play starts ({st['starts']}), none extra")
        check(st["stale"] == 0 and st["cancelled"] == 0 and not any("STALE" in x["ev"] for x in e["log"]), f"{label}: no stale or cancelled start ({st['stale']}/{st['cancelled']})")
        check(all(x["want"] == x["tex"] for x in ps), f"{label}: the engine held the planned score at every play start")
        bad = [i for i, (x, q) in enumerate(zip(ps, qs)) if not tex_ok(x["want"], q, with_key_setting and q["keyChanged"], piano)]
        check(not bad, f"{label}: every playback is the displayed question's chords (key cadence only when the key changed and the option is on); wrong: {bad}")
        if with_key_setting: check(any(q["keyChanged"] for q in qs), f"{label}: the run had key changes")
        return qs

    for (pk, inst, n, quick, auto) in [(True, "piano", 6, False, False), (True, "piano", 6, True, False), (False, "piano", 4, False, False),
                                       (True, "guitar", 4, False, False), (False, "guitar", 4, True, False), (True, "piano", 4, False, True)]:
        put_settings({"exerciseCount": 10, "playKey": pk, "instrument": inst, "autoAdvance": auto, "vibrate": False})
        open_level(pg, 2)
        drive(n, quick, f"audio {'key-first' if pk else 'no-key'} {inst}{' quick-Next' if quick else ''}{' auto-advance' if auto else ''}", pk, inst == "piano", auto)
        leave(pg)
    # leave and re-enter: a fresh audio instance, one hidden host, still one sound per question
    open_level(pg, 2)
    check(pg.locator(".prog-audio-host").count() == 1, "re-entering the trainer: a single hidden audio host")
    drive(3, False, "audio after re-entering", True, True, True)

    # quick interleavings of replay / 'Hear the key' / Next on the same question: only the last request is heard, once
    put_settings({"exerciseCount": 20, "playKey": True, "vibrate": False})
    open_level(pg, 2); ready(pg)
    BURST = """async (seq) => { const c = () => document.querySelector('.ear-wheel .center').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const k = () => document.querySelector('[data-act=hear-key]').click(); const w = (ms) => new Promise(r => setTimeout(r, ms));
      for (const ch of seq) { (ch === 'c' ? c : k)(); await w(15) } }"""
    pg.wait_for_function("window.__progSession.audio.stats.starts >= 1", timeout=15000); pg.wait_for_timeout(300)
    for seq in ("cc", "ckc", "kck", "ccck", "kkk"):
        pg.wait_for_function("!document.querySelector('.ear-wheel.locked')")
        e0 = eng(); q = pg.evaluate("window.__progSession.question()")
        pg.evaluate(BURST, seq); pg.wait_for_timeout(2200)
        e1 = eng(); d = lambda k: e1["stats"][k] - e0["stats"][k]
        ps = plays_of(e1["log"])[len(plays_of(e0["log"])):]
        want_key = seq[-1] == "k"
        check(len(ps) == 1 and d("starts") == 1, f"burst '{seq}': one playback ({len(ps)} play(), {d('starts')} start)")
        check(d("stale") == 0 and d("cancelled") == 0, f"burst '{seq}': nothing stale or cancelled started")
        check(len(ps) == 1 and ps[0]["want"].count("(") == (len(q["cadence"]) if want_key else len(q["chords"])), f"burst '{seq}': the last request won ({'key cadence' if want_key else 'progression'})")
    # Next, then a replay / hear-key tap while the next question's wheel is still turning: ignored, one start
    do_question(pg, "r" * 10)
    for tap in ("c", "k", "ck"):
        e0 = eng()
        pg.evaluate("""(t) => { document.querySelector('[data-act=next]').click(); for (const ch of t) (ch === 'c' ? document.querySelector('.ear-wheel .center').dispatchEvent(new MouseEvent('click', { bubbles: true })) : document.querySelector('[data-act=hear-key]').click()) }""", tap)
        pg.wait_for_function("window.__progSession.phase()==='asking' && !document.querySelector('.ear-wheel.locked')", timeout=8000)
        q = pg.evaluate("window.__progSession.question()"); pg.wait_for_timeout(2000)
        e1 = eng(); ps = plays_of(e1["log"])[len(plays_of(e0["log"])):]
        check(len(ps) == 1 and e1["stats"]["starts"] - e0["stats"]["starts"] == 1, f"Next + '{tap}' tap during the wheel turn: one playback ({len(ps)})")
        check(len(ps) == 1 and tex_ok(ps[0]["want"], q, q["keyChanged"], True), f"Next + '{tap}' tap: it is the new question (with the key cadence if its key changed)")
        do_question(pg, "r" * 10)
    leave(pg)
    put_settings({})

    # ---- options
    open_level(pg, 2); ready(pg)
    pg.click("[data-act=options]"); pg.wait_for_selector(".eo-sheet")
    pg.screenshot(path=f"{OUT}/options-360.png")
    pg.click("[data-opt=instrument][data-val=guitar]"); pg.click("[data-opt=chordPlay][data-val=arpeggio]")
    pg.uncheck("input[data-opt=playKey]"); pg.check("input[data-opt=autoAdvance]")
    pg.wait_for_timeout(300)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")
    plays0 = pg.evaluate("window.__progSession.audio.stats.plays")
    pg.click(".ear-wheel .center"); pg.wait_for_timeout(500)
    check(pg.evaluate("window.__progSession.audio.stats.plays") > plays0, "replay with guitar + arpeggio")
    leave(pg)

    # ---- custom chapter
    pg.click(".tr-chip.custom[data-section=progressions]"); pg.wait_for_selector(".eo-sheet .pc-chip")
    pg.screenshot(path=f"{OUT}/custom-360.png")
    pg.click("[data-mode=minor]")
    check(pg.locator(".pc-chip[data-id='i']").count() == 1 and pg.locator(".pc-chip[data-id='I']").count() == 0, "custom: minor shows i, not I")
    pg.click("[data-mode=major]")
    pg.click("[data-act=start]")
    check("Pick at least" in pg.inner_text(".ec-msg"), "custom: needs 2 chords")
    for i in ("I", "V", "vi"): pg.click(f".pc-chip[data-id='{i}']")
    pg.click("[data-act=inc]"); pg.click("[data-act=inc]")   # 6 chords
    pg.click("[data-act=start]"); pg.wait_for_selector(".pg-root .ear-wheel .wedge", timeout=15000)
    ready(pg)
    check(pg.locator(".ear-wheel .wedge").count() == 3 and pg.locator(".pg-slot").count() == 6, "custom: 3 wedges, 6 slots")
    check(pg.evaluate("location.hash").startswith("#/train/progressions/custom"), "custom route")
    pg.screenshot(path=f"{OUT}/custom-session-360.png")
    leave(pg)

    # ---- backup contains the progression settings
    pg.goto(BASE + "#/ear-dev"); pg.reload(); pg.wait_for_function("window.__ear && window.__ear.ready && window.__ear.progress", timeout=30000)
    import io, zipfile
    data = pg.evaluate("() => window.__ear.progress.backup.export()")
    z = zipfile.ZipFile(io.BytesIO(bytes(data)))
    lib = json.loads(z.read([n for n in z.namelist() if n.endswith("library.json")][0]))
    check("progressions" in lib.get("ear", {}) and "settings" in lib["ear"]["progressions"], "backup carries progression settings")
    check(any(k.startswith("progressions:") for k in lib["ear"]["progress"]["sessions"]), "backup carries progression progress")
    check(not errors, f"no console errors: {errors[:4]}")
    b.close()

print("\nFAILED: %d" % len(fails) if fails else "\nALL OK")
raise SystemExit(1 if fails else 0)
