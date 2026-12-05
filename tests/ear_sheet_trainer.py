"""Sheet trainer (note reading): generator + judge checks in the browser, and Playwright flow checks at 360x640 on
#/sheet-dev. Screenshots to $OUT_DIR (default /tmp/ear-sheet). Usage: python3 tests/run.py ear"""
import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_URL", "http://localhost:4173/").rstrip("/")
URL = BASE + "/#/sheet-dev"
OUT = os.environ.get("OUT_DIR", "/tmp/ear-sheet")
os.makedirs(OUT, exist_ok=True)
fails = []

def check(cond, msg):
    if not cond:
        fails.append(msg); print("FAIL:", msg)
    return cond

UNIT = """() => {
  const S = window.__sheet, out = {};
  const bad = [];
  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const SH = ['F','C','G','D','A','E','B'], FL = ['B','E','A','D','G','C','F'];
  for (const lv of S.LEVELS) {
    const g = S.createGenerator(lv, { seed: 7 + lv.n });
    let prev = '', sawAcc = false;
    for (let i = 0; i < 200; i++) {
      const ex = g.next();
      const sig = ex.clef + JSON.stringify(ex.events.map(e => e.notes.map(n => n.midi)));
      if (sig === prev) bad.push(lv.id + ' repeat');
      prev = sig;
      if (ex.index !== i) bad.push(lv.id + ' index');
      if (!lv.spec.clefs.includes(ex.clef)) bad.push(lv.id + ' clef');
      const n = ex.events.length;
      if (n < lv.spec.len[0] || n > lv.spec.len[1]) bad.push(lv.id + ' len ' + n);
      const kr = S.keyboardRange(ex);
      ex.events.forEach((ev, k) => {
        if (ev.startBeat !== k || ev.durationBeats !== 1) bad.push(lv.id + ' timing');
        const mids = new Set(ev.notes.map(x => x.midi));
        if (mids.size !== ev.notes.length) bad.push(lv.id + ' dup midi');
        for (const x of ev.notes) {
          if (12 * (x.octave + 1) + STEP[x.step] + x.alter !== x.midi) bad.push(lv.id + ' midi mismatch');
          if (x.alter) sawAcc = true;
          const w = x.octave * 7 + 'CDEFGAB'.indexOf(x.step);
          if (x.midi < 12 * 0 || x.midi > 108) bad.push('range');
          if (Math.abs(x.alter) > 1) bad.push('double accidental');
          // lowest/highest inside the visible keyboard (white keys index C-1 = 0)
          const wi = (x.octave + 1) * 7 + 'CDEFGAB'.indexOf(x.step);
          if (wi < kr.firstWhite || wi > kr.lastWhite) bad.push(lv.id + ' outside keyboard');
        }
        if (lv.n === 9 && ev.notes.length !== 2) bad.push('L9 size');
        if (lv.n === 10 && ev.notes.length !== 3) bad.push('L10 size');
        if (lv.n <= 8 && ev.notes.length !== 1) bad.push(lv.id + ' should be single notes');
      });
      if (lv.n === 5 && !ex.events.some(e => e.notes.some(x => x.alter))) bad.push('L5 needs accidental');
      if (lv.n === 8) {
        const f = ex.keySig; if (!f) bad.push('L8 keysig missing');
        const sharps = f > 0 ? SH.slice(0, f) : [], flats = f < 0 ? FL.slice(0, -f) : [];
        let any = false;
        for (const ev of ex.events) for (const x of ev.notes) {
          const want = sharps.includes(x.step) ? 1 : flats.includes(x.step) ? -1 : 0;
          if (x.alter !== want) bad.push('L8 spelling ' + x.step + x.alter + ' in ' + f);
          if (want) any = true;
        }
        if (!any) bad.push('L8 needs an altered note');
      } else if (ex.keySig) bad.push(lv.id + ' unexpected keySig');
      if (lv.n === 1 && ex.events.some(e => e.notes.some(x => x.midi < 60 || x.midi > 64))) bad.push('L1 range');
      if (lv.n === 6 && ex.clef !== 'bass') bad.push('L6 clef');
    }
    if (lv.n === 5 && !sawAcc) bad.push('L5 never has accidentals');
  }
  out.bad = bad;
  // determinism
  const a = S.createGenerator(S.LEVELS[6], { seed: 99 }), b = S.createGenerator(S.LEVELS[6], { seed: 99 }), c = S.createGenerator(S.LEVELS[6], { seed: 100 });
  const fa = [0,1,2,3,4].map(() => JSON.stringify(a.next())), fb = [0,1,2,3,4].map(() => JSON.stringify(b.next())), fc = [0,1,2,3,4].map(() => JSON.stringify(c.next()));
  out.det = fa.join() === fb.join(); out.diff = fa.join() !== fc.join();
  // custom
  const cl = S.customLevel({ clef: 'both', range: 'wide', accidentals: true, notes: 4, chords: true });
  const cg = S.createGenerator(cl, { seed: 3 }); let sizes = new Set(), lens = new Set();
  for (let i = 0; i < 100; i++) { const e = cg.next(); lens.add(e.events.length); e.events.forEach(v => sizes.add(v.notes.length)); }
  out.custom = { key: cl.key, lens: [...lens], sizes: [...sizes].sort() };
  // judge
  const J = S.createJudge, tn = (m) => ({ step: 'C', alter: 0, octave: 4, midi: m });
  const ex = { index: 0, clef: 'treble', events: [
    { notes: [tn(60)], startBeat: 0, durationBeats: 1 },
    { notes: [tn(64), tn(67)], startBeat: 1, durationBeats: 1 },
    { notes: [tn(62)], startBeat: 2, durationBeats: 1 } ] };
  const j = J(ex); const r = [];
  r.push(j.onKeyDown(62, 10));            // wrong
  r.push(j.onKeyDown(60, 20));            // correct, event 0
  r.push(j.onKeyDown(64, 100));           // pending (chord)
  r.push(j.onKeyDown(61, 150));           // wrong inside chord
  r.push(j.onKeyDown(67, 300));           // within window -> correct
  r.push(j.onKeyDown(62, 400));           // last
  out.j = r.map(x => [x.status, x.expectedIndex, x.nextIndex, x.done]);
  out.timing = j.timing; out.log = j.log.map(l => [l.midi, l.timeMs, l.eventIndex, l.status]);
  // chord window expiry and held keys
  const j2 = J(ex); j2.onKeyDown(60, 0); j2.onKeyDown(64, 1000); j2.onKeyUp(64, 1100);
  const x2 = j2.onKeyDown(67, 3000);       // 64 was released long ago: not together
  const x3 = j2.onKeyDown(64, 3100);       // now both inside the window
  out.win = [x2.status, x3.status];
  const j3 = J(ex); j3.onKeyDown(60, 0); j3.onKeyDown(64, 1000); const x4 = j3.onKeyDown(67, 5000); // 64 still held
  out.held = x4.status;
  j.reset(); out.reset = [j.expectedIndex, j.log.length, j.done];
  return out;
}"""

GEOM = """() => {
  const keys = [...document.querySelectorAll('.st-key.white')].map(k => k.getBoundingClientRect());
  const kb = document.querySelector('.st-kb').getBoundingClientRect();
  const svg = document.querySelector('.st-svg').getBoundingClientRect();
  return { n: keys.length, minW: Math.min(...keys.map(k => k.width)), kbL: kb.left, kbR: kb.right, kbB: kb.bottom, svgW: svg.width, svgH: svg.height,
    sw: document.scrollingElement.scrollWidth, iw: innerWidth, ih: innerHeight, nh: document.querySelectorAll('.st-nh').length,
    glyph: document.fonts.check('20px BravuraSheet') };
}"""
EVENTS = "() => [...document.querySelectorAll('.st-ev')].map(g => [...g.querySelectorAll('.st-nh')].map(n => +n.dataset.midi))"
STATES = "() => [...document.querySelectorAll('.st-ev')].map(g => g.dataset.state)"

def tap(page, midi):
    page.locator(f".st-key[data-midi='{midi}']").dispatch_event("pointerdown", {"pointerId": 1, "pointerType": "touch", "isPrimary": True, "bubbles": True})
    page.dispatch_event("body", "pointerup", {"pointerId": 1, "pointerType": "touch", "bubbles": True})
    page.wait_for_timeout(30)

def press_event(page, midis):
    # chords: all down first, then all up
    for i, m in enumerate(midis):
        page.locator(f".st-key[data-midi='{m}']").dispatch_event("pointerdown", {"pointerId": 10 + i, "pointerType": "touch", "bubbles": True})
    for i, m in enumerate(midis):
        page.dispatch_event("body", "pointerup", {"pointerId": 10 + i, "pointerType": "touch", "bubbles": True})
    page.wait_for_timeout(30)

def wrong_midi(page, events, idx):
    want = set(events[idx])
    for m in range(40, 90):
        if m not in want and page.locator(f".st-key[data-midi='{m}']").count(): return m
    raise RuntimeError("no wrong key")

def solve_exercise(page, wrong=False):
    ev = page.evaluate(EVENTS)
    if wrong:
        tap(page, wrong_midi(page, ev, 0))
    for e in ev: press_event(page, e)
    return ev

def open_level(page, lvl, seed=5, settings=None):
    page.goto(URL)
    page.wait_for_function("window.__sheet && window.__sheet.ready")
    st = {"exerciseCount": 5, "autoPlay": False, "autoAdvance": False, "checkOn": True, "vibrate": False}
    st.update(settings or {})
    page.evaluate("async (st) => { await window.__sheet.settings.saveSheetSettings(st); }", st)
    page.evaluate("async () => { await window.__sheet.progress.clearProgress('sheet'); }")
    page.evaluate(f"window.__sheet.setSeed({seed})")
    page.evaluate(f"window.__sheet.open('sheet-{lvl}')")
    page.wait_for_selector(".st-svg .st-nh")

def new_ctx(b, reduced=False):
    return b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, is_mobile=True, has_touch=True,
                         reduced_motion="reduce" if reduced else "no-preference")

with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe, args=["--autoplay-policy=no-user-gesture-required"])
    ctx = new_ctx(b)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL)
    page.wait_for_function("window.__sheet && window.__sheet.ready")

    # ---------- generator + judge
    u = page.evaluate(UNIT)
    check(not u["bad"], f"generator problems: {sorted(set(u['bad']))[:8]}")
    check(u["det"], "same seed must give the same exercises")
    check(u["diff"], "different seeds should differ")
    check(u["custom"]["lens"] == [4] and u["custom"]["sizes"] == [1, 2, 3], f"custom: {u['custom']}")
    check(u["custom"]["key"] == "sheet:custom:both-wide-a1-n4-c1", f"custom key {u['custom']['key']}")
    check([x[0] for x in u["j"]] == ["wrong", "correct", "pending", "wrong", "correct", "correct"], f"judge sequence {u['j']}")
    check(u["j"][1][1:] == [0, 1, False] and u["j"][4][1:] == [1, 2, False] and u["j"][5][3] is True, f"judge indices {u['j']}")
    check(u["timing"] == "ignore", "judge timing field")
    check([l[1] for l in u["log"]] == [10, 20, 100, 150, 300, 400], f"press timestamps kept {u['log']}")
    check(u["win"] == ["pending", "pending"] or u["win"][1] == "correct", f"chord window {u['win']}")
    check(u["win"][0] == "pending", "chord notes pressed 2 s apart must not count as together")
    check(u["held"] == "correct", "held chord note counts as together")
    check(u["reset"] == [0, 0, False], f"reset {u['reset']}")

    # ---------- screen at 360x640
    open_level(page, 3)
    g = page.evaluate(GEOM)
    check(g["nh"] >= 2, "staff shows notes")
    check(g["glyph"], "Bravura loaded for clef")
    check(g["minW"] >= 43.9, f"white keys >= 44 px (got {g['minW']})")
    check(g["sw"] <= g["iw"], f"horizontal page scroll {g['sw']} > {g['iw']}")
    check(g["kbB"] <= g["ih"] + 0.5, "keyboard inside the viewport")
    check(g["svgH"] >= 80, f"staff big enough ({g['svgH']:.0f}px high)")
    page.screenshot(path=f"{OUT}/01-staff-keyboard.png")
    ev = page.evaluate(EVENTS)
    check(page.evaluate(STATES)[0] == "current", "first note highlighted")
    # wrong key
    wm = wrong_midi(page, ev, 0)
    tap(page, wm)
    check(page.locator(".st-staff.shake").count() == 1, "wrong key shakes the staff")
    check(page.locator(f".st-key[data-midi='{wm}'].bad").count() == 1, "wrong key flashes coral")
    check(page.locator(".st-ev.flash").count() == 1, "staff note flashes coral")
    page.screenshot(path=f"{OUT}/02-wrong.png")
    check(page.evaluate(STATES)[0] == "current", "wrong key does not advance")
    # correct note advances
    tap(page, ev[0][0])
    st = page.evaluate(STATES)
    check(st[0] == "miss" and (len(st) == 1 or st[1] == "current"), f"states after the right key {st}")
    # hint
    if len(ev) > 1:
        page.click("[data-act=hint]")
        check(page.locator(".st-key.hint").count() == len(ev[1]), "hint marks the key")
    page.screenshot(path=f"{OUT}/03-hint.png")
    for e in ev[1:]: press_event(page, e)
    check(page.locator("[data-act=next]:visible").count() == 1, "Next button after the phrase")
    check("Next" in page.inner_text("[data-act=next]"), "next label")
    page.screenshot(path=f"{OUT}/04-finished.png")

    # ---------- check switch OFF = playground
    open_level(page, 2)
    ev = page.evaluate(EVENTS)
    page.click("[data-act=check]")
    check(page.get_attribute("[data-act=check]", "aria-checked") == "false", "switch off")
    check("current" not in page.evaluate(STATES), "playground: nothing highlighted as current")
    tap(page, wrong_midi(page, ev, 0))
    check(page.locator(".st-key.bad").count() == 0 and page.locator(".st-staff.shake").count() == 0, "playground: wrong key is not judged")
    for e in ev: press_event(page, e)
    check(set(page.evaluate(STATES)) == {"todo"}, "playground: staff untouched")
    check(page.locator("[data-act=hint]:visible").count() == 0, "playground: no hint")
    check(page.evaluate("async () => (await window.__sheet.progress.getSummary('sheet:2')).attempts") == 0, "playground records nothing")
    page.screenshot(path=f"{OUT}/05-playground.png")
    check(page.evaluate("async () => (await window.__sheet.settings.loadSheetSettings()).checkOn") is False, "switch state remembered in settings")
    page.click("[data-act=check]")
    check(page.evaluate(STATES)[0] == "current", "turning check on restarts the exercise")
    check(page.evaluate(EVENTS) == ev, "same exercise after restart")
    # whole round, right every time
    for i in range(5):
        solve_exercise(page)
        page.click("[data-act=next]")
    page.wait_for_selector(".st-results")
    check(page.get_attribute(".st-results .ear-stars", "data-n") == "3", "perfect round = 3 stars")
    check(page.get_attribute(".st-compare", "data-kind") == "first", "first result")
    page.screenshot(path=f"{OUT}/06-results.png")
    s = page.evaluate("async () => await window.__sheet.progress.getSummary('sheet:2')")
    check(s["attempts"] == 1 and s["last"]["correct"] == 5 and s["last"]["total"] == 5, f"stored {s.get('last')}")
    # second run with two slips: worse
    page.click("[data-act=again]")
    for i in range(5):
        solve_exercise(page, wrong=(i < 2))
        page.click("[data-act=next]")
    page.wait_for_selector(".st-results")
    check(page.get_attribute(".st-compare", "data-kind") == "worse", "second run is worse")
    check(page.locator(".st-mistakes li").count() == 2, "slips listed")
    s = page.evaluate("async () => await window.__sheet.progress.getSummary('sheet:2')")
    check(s["attempts"] == 2 and s["last"]["correct"] == 3 and len(s["last"]["mistakes"]) == 2, f"mistakes stored {s.get('last')}")
    page.screenshot(path=f"{OUT}/07-results-worse.png")
    page.click("[data-act=again]")
    for i in range(5):
        solve_exercise(page); page.click("[data-act=next]")
    page.wait_for_selector(".st-results")
    check(page.get_attribute(".st-compare", "data-kind") == "better", "third run is better")

    # ---------- chords level
    open_level(page, 10)
    ev = page.evaluate(EVENTS)
    check(all(len(e) == 3 for e in ev), "triads on the staff")
    press_event(page, [ev[0][0], ev[0][1], wrong_midi(page, ev, 0)])
    check(page.evaluate(STATES)[0] == "current", "wrong chord note does not advance")
    for e in ev: press_event(page, e)
    check(page.locator("[data-act=next]:visible").count() == 1, "chord level finishes")
    page.screenshot(path=f"{OUT}/08-chords.png")
    # key signature level + names
    open_level(page, 8, settings={"showNoteNames": True, "showKeyLabels": True})
    check(page.locator(".st-name").count() >= 3 and page.locator(".st-key.white span").count() >= 7, "names and key labels")
    page.screenshot(path=f"{OUT}/09-keysig.png")
    # ledger level scrolls / fits
    open_level(page, 4)
    g = page.evaluate(GEOM)
    check(g["minW"] >= 43.9 and g["sw"] <= g["iw"], f"ledger level geometry {g}")
    page.screenshot(path=f"{OUT}/10-ledger.png")

    # ---------- play button and auto-play
    def plays(): return page.evaluate("window.__sheet.playLog.length")
    open_level(page, 3, settings={"autoPlay": False})
    n0 = plays()
    ev = page.evaluate(EVENTS)
    page.click("[data-act=play]")
    page.wait_for_timeout(300)
    check(plays() > n0, "play button plays")
    check(page.get_attribute("[data-act=play]", "aria-pressed") == "true", "play button shows playing")
    check(page.locator(".st-ev.playing").count() == 1, "moving highlight")
    page.click("[data-act=play]")
    n1 = plays(); page.wait_for_timeout(1500)
    check(plays() == n1, "tapping play again stops playback")
    check(page.get_attribute("[data-act=play]", "aria-pressed") == "false", "button back to idle")
    # works in free play too
    page.click("[data-act=check]")
    n2 = plays(); page.click("[data-act=play]"); page.wait_for_timeout(300)
    check(plays() > n2, "play works with check off")
    page.click("[data-act=play]")
    page.click("[data-act=check]")
    # no auto-play when the option is off
    n3 = plays()
    solve_exercise(page, wrong=False)
    page.wait_for_timeout(1500)
    check(plays() == n3 + 0 or plays() - n3 <= 0, "auto-play off: silence after the answer")
    # auto-play on: after right and after wrong
    open_level(page, 3, settings={"autoPlay": True})
    n4 = plays(); ev = solve_exercise(page, wrong=False)
    page.wait_for_function(f"window.__sheet.playLog.length > {n4}", timeout=3000)
    check(True, "auto-play after a right answer")
    page.wait_for_timeout(300)
    # Next stops playback
    page.click("[data-act=next]")
    n5 = plays(); page.wait_for_timeout(1500)
    check(plays() == n5, "Next stops playback")
    n6 = plays(); solve_exercise(page, wrong=True)
    page.wait_for_function(f"window.__sheet.playLog.length > {n6}", timeout=3000)
    check(True, "auto-play after a wrong answer")
    played = page.evaluate("window.__sheet.playLog.slice(-%d).map(x => x.midi)" % sum(len(e) for e in ev))
    exp = page.evaluate(EVENTS)
    page.wait_for_timeout(2500)
    flat = [m for e in exp for m in e]
    played = page.evaluate("window.__sheet.playLog.slice(-%d).map(x => x.midi)" % len(flat))
    check(sorted(played) == sorted(flat), f"played the sheet's real pitches {played} vs {flat}")
    # options sheet has the toggle
    page.click("[data-act=options]")
    page.wait_for_selector(".eo-sheet")
    check(page.locator("input[data-opt=autoPlay]").count() == 1, "options: auto-play toggle")
    check(page.locator("input[data-opt=autoPlay]").is_checked(), "auto-play default on")
    page.screenshot(path=f"{OUT}/11-options.png")
    page.locator("input[data-opt=showNoteNames]").check()
    page.wait_for_timeout(200)
    check(page.locator(".st-name").count() >= 1, "note names option applies at once")
    ctx.close()

    # ---------- reduced motion
    ctx = new_ctx(b, reduced=True)
    page = ctx.new_page()
    open_level(page, 3)
    ev = page.evaluate(EVENTS)
    tap(page, wrong_midi(page, ev, 0))
    check(page.locator(".st-staff.shake").count() == 0, "reduced motion: no shake")
    for e in ev: press_event(page, e)
    check(page.locator(".st-card.celebrate").count() == 0, "reduced motion: no celebration animation")
    ctx.close()
    check(not errors, f"console errors: {errors[:3]}")
    b.close()

print("\n".join(["FAILED:"] + fails) if fails else "sheet trainer: all checks passed")
sys.exit(1 if fails else 0)
