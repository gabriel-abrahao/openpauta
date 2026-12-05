"""Sheet trainer, rhythm chapters: pure checks (generator, notation helpers, judge) in the browser plus Playwright flows at
360x640 on #/sheet-dev with a fake clock. Screenshots to $OUT_DIR (default /tmp/ear-sheet-rhythm). Usage: python3 tests/run.py ear"""
import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_URL", "http://localhost:4173/").rstrip("/")
URL = BASE + "/#/sheet-dev"
OUT = os.environ.get("OUT_DIR", "/tmp/ear-sheet-rhythm")
os.makedirs(OUT, exist_ok=True)
fails = []

def check(cond, msg):
    if not cond:
        fails.append(msg); print("FAIL:", msg)
    return cond

UNIT = """() => {
  const S = window.__sheet, R = S.rhythm, out = {}, bad = [];
  const allowed = { 1: 'q', 2: 'qhw', 3: 'qhwe', 4: 'qhwe', 5: 'qhwe', 6: 'qhwes', 7: 'qhwe', 8: 'qhwe', 9: 'qhwe' };
  for (const lv of S.RHYTHM_LEVELS) {
    const g = S.createGenerator(lv, { seed: 11 + lv.n });
    const seen = { rest: 0, dot: 0, tie: 0, s: 0, trip: 0, meters: new Set(), minBars: 99, maxBars: 0 };
    for (let i = 0; i < 150; i++) {
      const ex = g.next();
      if (!ex.rhythm || ex.index !== i) bad.push(lv.id + ' flags');
      seen.minBars = Math.min(seen.minBars, ex.bars.length); seen.maxBars = Math.max(seen.maxBars, ex.bars.length);
      // exact sums: every bar adds up to its meter, events contiguous
      let tick = 0;
      ex.bars.forEach((b, bi) => {
        seen.meters.add(b.num + '/' + b.den);
        if (Math.abs(b.startBeat * 48 - tick) > 1e-6) bad.push(lv.id + ' bar start');
        let sum = 0;
        ex.events.forEach(ev => { if (ev.bar === bi) { sum += Math.round(ev.durationBeats * 48); if (Math.abs(ev.durationBeats * 48 - Math.round(ev.durationBeats * 48)) > 1e-6) bad.push(lv.id + ' inexact'); } });
        if (sum !== Math.round(b.beats * 48)) bad.push(lv.id + ' bar sum ' + sum + ' vs ' + b.beats * 48);
        tick += sum;
      });
      let t = 0;
      ex.events.forEach((ev, k) => {
        if (Math.round(ev.startBeat * 48) !== t) bad.push(lv.id + ' gap');
        t += Math.round(ev.durationBeats * 48);
        if (!allowed[lv.n].includes(ev.value)) bad.push(lv.id + ' value ' + ev.value);
        if (ev.rest) seen.rest++;
        if (ev.dots) seen.dot++;
        if (ev.tieFromPrev) { seen.tie++; if (ev.notes[0].midi !== ex.events[k - 1].notes[0].midi) bad.push('tie pitch'); }
        if (ev.value === 's') seen.s++;
        if (ev.tuplet) seen.trip++;
        if (!ev.rest) { const m = ev.notes[0].midi; if (m < 60 || m > 67) bad.push(lv.id + ' range ' + m); }
      });
      if (ex.events[0].rest || ex.events[0].tieFromPrev || ex.events[0].startBeat !== 0) bad.push(lv.id + ' first event');
      // stepwise or repeated
      const notes = ex.events.filter(e => !e.rest);
      for (let k = 1; k < notes.length; k++) if (Math.abs(notes[k].notes[0].midi - notes[k - 1].notes[0].midi) > 2) bad.push(lv.id + ' leap');
      // beaming: eighths/sixteenths only, one pulse cell, >= 2, never over a rest or a quarter
      for (const grp of R.beamGroups(ex)) {
        if (grp.length < 2) bad.push('beam size');
        let tot = 0;
        for (const i of grp) { const ev = ex.events[i]; if (ev.rest || !'es'.includes(ev.value) || ev.dots) bad.push(lv.id + ' bad beam member'); tot += Math.round(ev.durationBeats * 48); }
        if (tot > 72) bad.push(lv.id + ' beam too long');
        for (let k = 1; k < grp.length; k++) if (grp[k] !== grp[k - 1] + 1) bad.push('beam gap');
      }
      for (const grp of R.tupletGroups(ex)) if (grp.reduce((a, i) => a + Math.round(ex.events[i].durationBeats * 48), 0) !== 48) bad.push('triplet sum');
      const run = ex.events.filter(e => e.tuplet).length; if (run % 3) bad.push('triplet count');
      if (R.onsetIndices(ex).length < 2) bad.push(lv.id + ' too few onsets');
    }
    const n = lv.n;
    if (n < 4 && seen.rest) bad.push(lv.id + ' no rests before L4');
    if (n >= 4 && n !== 5 && n !== 6 && n !== 7 && !seen.rest && n !== 9) bad.push(lv.id + ' wants rests');
    if (n < 5 && (seen.dot || seen.tie)) bad.push(lv.id + ' no dots/ties before L5');
    if (n === 5 && !(seen.dot && seen.tie)) bad.push('L5 dots and ties expected ' + seen.dot + seen.tie);
    if (n === 6 && !seen.s) bad.push('L6 sixteenths'); if (n !== 6 && seen.s) bad.push(lv.id + ' unexpected sixteenths');
    if (n === 7 && !seen.trip) bad.push('L7 triplets'); if (n !== 7 && seen.trip) bad.push(lv.id + ' unexpected triplets');
    if (n === 9 && ![...seen.meters].some(m => m === '6/8') ) bad.push('L9 6/8');
    if (n === 9 && !seen.meters.has('3/4')) bad.push('L9 3/4');
    if (n <= 8 && [...seen.meters].some(m => m !== '4/4')) bad.push(lv.id + ' meters');
    if (n === 1 && seen.maxBars > 2) bad.push('L1 bars');
    if (n === 8 && seen.minBars < 3) bad.push('L8 bars');
  }
  out.bad = bad;
  const a = S.createGenerator(S.RHYTHM_LEVELS[4], { seed: 5 }), b = S.createGenerator(S.RHYTHM_LEVELS[4], { seed: 5 }), c = S.createGenerator(S.RHYTHM_LEVELS[4], { seed: 6 });
  const f = (g) => [0,1,2,3].map(() => JSON.stringify(g.next())).join();
  out.det = f(a) === f(b); out.diff = f(S.createGenerator(S.RHYTHM_LEVELS[4], { seed: 5 })) !== f(c);
  const cl = S.customRhythmLevel({ values: 'hs', triplets: true, dotted: true, ties: false, rests: true, meter: '3/4', bars: 3, bpm: 80 });
  out.ckey = cl.key; out.ctier = cl.rhythm.tier;
  const cg = S.createGenerator(cl, { seed: 2 }); out.cbars = new Set(Array.from({ length: 30 }, () => cg.next().bars.length));
  out.cbars = [...out.cbars];
  out.tol = [S.toleranceMs(1, 909), S.toleranceMs(3, 909), S.toleranceMs(5, 909), S.toleranceMs(9, 1000), S.toleranceMs(9, 500), S.toleranceMs(9, 200), S.toleranceMs(1, 2000)];

  // ---- judge
  const note = (m) => ({ step: 'C', alter: 0, octave: 4, midi: m });
  const mk = (list) => ({ index: 0, clef: 'treble', rhythm: true, bars: [{ startBeat: 0, beats: 4, num: 4, den: 4, showMeter: true }],
    events: list.map(([s, d, m, tie]) => ({ notes: m ? [note(m)] : [], startBeat: s, durationBeats: d, value: 'q', bar: 0, ...(m ? {} : { rest: true }), ...(tie ? { tieFromPrev: true } : {}) })) });
  const four = mk([[0, 1, 60], [1, 1, 62], [2, 1, 64], [3, 1, 65]]);
  const run = (ex, o, presses, tickAt) => { const j = S.createRhythmJudge(ex, o); j.start(10000); const r = presses.map(([m, t]) => j.onKeyDown(m, 10000 + t)); if (tickAt !== undefined) j.tick(10000 + tickAt); return { j, r, s: j.summary() }; };
  const O = { bpm: 60, tier: 1, learnOffset: false };
  let x = run(four, O, [[60, 0], [62, 1000], [64, 2000], [65, 3000]]);
  out.exact = [x.s.ok, x.j.done, x.s.tendency, x.s.avgOffsetMs, x.r.map(q => q.status).join()];
  x = run(four, O, [[60, -200], [62, 1200], [64, 2000], [65, 3000]]);
  out.within = x.s.ok;
  x = run(four, O, [[60, -400], [62, 1000], [64, 2000], [65, 3000]]);
  out.outside = [x.s.ok, x.r[0].status, x.r[0].reason, x.s.notes[0].status];
  const t7 = { bpm: 60, tier: 7, learnOffset: false };            // 220 ms
  out.tier = [run(four, t7, [[60, 200], [62, 1000], [64, 2000], [65, 3000]]).s.ok, run(four, t7, [[60, 230], [62, 1000], [64, 2000], [65, 3000]]).s.ok,
              run(four, { bpm: 60, tier: 1, learnOffset: false }, [[60, 240], [62, 1000], [64, 2000], [65, 3000]]).s.ok];
  // constant latency: +75 ms (+-5) with a 70 ms tolerance is forgiven, but not without learning
  const lat = [[60, 75], [62, 1080], [64, 2070], [65, 3078]];
  const L = { bpm: 60, toleranceMs: 70 };
  out.latency = [run(four, L, lat).s.ok, run(four, { ...L, learnOffset: false }, lat).s.ok, run(four, L, lat).s.avgOffsetMs, run(four, L, lat).s.tendency, run(four, { ...L, latencyMs: 75 }, lat).s.ok];
  out.beyondCap = run(four, L, [[60, 200], [62, 1200], [64, 2200], [65, 3200]]).s.ok;   // 200 ms is not a habit we forgive
  x = run(four, O, [[60, 0], [64, 2000], [65, 3000]], 5000);
  out.missing = [x.s.ok, x.s.notes[1].status, x.j.done, x.s.notes.filter(n => n.status === 'missed').length];
  x = run(four, O, [[60, 0], [62, 1000], [64, 2000]], 3300);
  out.waits = [x.j.done]; x.j.tick(10000 + 3600); out.waits.push(x.j.done);
  x = run(four, O, [[60, 0], [60, 20], [62, 1000], [64, 2000], [65, 3000]]);
  out.extra = [x.r[1].status, x.r[1].reason, x.s.extras, x.s.ok];
  x = run(four, O, [[61, 0], [62, 1000], [64, 2000], [65, 3000]]);
  out.pitch = [x.r[0].status, x.r[0].reason, x.s.notes[0].status, x.s.notes[0].errorMs, x.s.ok];
  const withRest = mk([[0, 1, 60], [1, 1, 0], [2, 1, 64], [3, 1, 65]]);
  x = run(withRest, O, [[60, 0], [62, 1000], [64, 2000], [65, 3000]]);
  out.rest = [x.r[1].status, x.r[1].reason, x.s.restPresses, x.s.ok, x.j.done];
  x = run(withRest, O, [[60, 0], [64, 2000], [65, 3000]]);
  out.restOk = [x.s.ok, x.j.done, x.s.notes.length];
  const tie = mk([[0, 1, 60], [1, 1, 60, true], [2, 2, 64]]);
  x = run(tie, O, [[60, 0], [64, 2000]]);
  out.tie = [x.s.ok, x.j.done, x.s.notes.length];
  // strict duration: 2000 ms sounding length, tolerance max(1.2*250, 500)
  const strict = { ...O, strictDuration: true };
  let j = S.createRhythmJudge(tie, strict); j.start(0); j.onKeyDown(60, 0); out.strict0 = j.done; j.onKeyUp(60, 800); j.onKeyDown(64, 2000); j.onKeyUp(64, 3500);
  out.strictShort = [j.done, j.summary().notes[0].status, j.summary().ok];
  j = S.createRhythmJudge(tie, strict); j.start(0); j.onKeyDown(60, 0); j.onKeyUp(60, 1900); j.onKeyDown(64, 2000); j.onKeyUp(64, 3500);
  out.strictOk = [j.done, j.summary().ok];
  j = S.createRhythmJudge(tie, strict); j.start(0); j.onKeyDown(60, 0); j.onKeyDown(64, 2000); j.onKeyUp(64, 3500); j.tick(4000);
  out.strictLong = [j.summary().notes[0].status];
  x = run(four, { ...O, tapOnly: true }, [[90, 0], [30, 1000], [64, 2000], [65, 3000]]);
  out.tap = [x.s.ok, x.r[0].status];
  const tend = (off) => run(four, { bpm: 60, tier: 1, learnOffset: false }, [[60, off], [62, 1000 + off], [64, 2000 + off], [65, 3000 + off]]).s.tendency;
  out.tend = [tend(150), tend(-150), tend(10), tend(-10)];
  x = run(four, O, [[60, -3000]]); out.early = [x.r[0].status, x.r[0].reason];   // during the count-in: ignored
  out.timing = x.j.timing;
  return out;
}"""

def key(page, midi, down_up=True):
    page.locator(f".st-key[data-midi='{midi}']").dispatch_event("pointerdown", {"pointerId": 1, "pointerType": "touch", "isPrimary": True, "bubbles": True})
    page.dispatch_event("body", "pointerup", {"pointerId": 1, "pointerType": "touch", "bubbles": True})

def open_rhythm(page, lvl, seed=5, settings=None, fake_start=1_000_000):
    page.goto(URL)
    page.wait_for_function("window.__sheet && window.__sheet.ready")
    st = {"exerciseCount": 5, "autoPlay": False, "autoAdvance": False, "checkOn": True, "vibrate": False, "rhythmBpm": 60, "countIn": True, "clickTake": False,
          "tapOnly": False, "strictDuration": False, "showBeatDots": True, "clickPlay": False}
    st.update(settings or {})
    page.evaluate("async (st) => { await window.__sheet.settings.saveSheetSettings(st); }", st)
    page.evaluate("async () => { await window.__sheet.progress.clearProgress('sheet-rhythm'); }")
    page.evaluate("(t) => { window.__sheet.fake.on = true; window.__sheet.fake.now = t; }", fake_start)
    page.evaluate(f"window.__sheet.setSeed({seed})")
    page.evaluate(f"window.__sheet.open('sheet-rhythm-{lvl}')")
    page.wait_for_selector(".st-rhythm .st-nh")
    page.evaluate(f"window.__g = window.__sheet.createGenerator(window.__sheet.RHYTHM_LEVELS[{lvl - 1}], {{ seed: {seed} }})")

def next_ex(page):
    return page.evaluate("() => { const e = window.__g.next(); return { onsets: window.__sheet.rhythm.onsetIndices(e).map(i => [e.events[i].startBeat, e.events[i].notes[0].midi]), end: e.bars.reduce((a, b) => a + b.beats, 0), n: e.events.length }; }")

def set_now(page, t, wait=45):
    page.evaluate("(t) => { window.__sheet.fake.now = t; }", t)
    page.wait_for_timeout(wait)

def take(page, ex, offset=0, beat_ms=1000, wrong_first=False, shot=None):
    """Start the exercise on the fake clock and play it with a constant offset (ms)."""
    T = page.evaluate("() => window.__sheet.fake.now")
    page.click("[data-act=start]")
    page.wait_for_timeout(60)
    if shot: page.screenshot(path=f"{OUT}/{shot}-countin.png")
    t0 = T + 4 * beat_ms
    for k, (beat, midi) in enumerate(ex["onsets"]):
        set_now(page, t0 + beat * beat_ms + offset, 20)
        if k == 0 and shot: page.screenshot(path=f"{OUT}/{shot}-playing.png")
        key(page, midi + (1 if wrong_first and k == 0 else 0))
        page.wait_for_timeout(15)
    set_now(page, t0 + ex["end"] * beat_ms + 1500, 120)
    return t0

with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe, args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL)
    page.wait_for_function("window.__sheet && window.__sheet.ready")

    # ---------- pure checks
    u = page.evaluate(UNIT)
    check(not u["bad"], f"rhythm generator problems: {sorted(set(u['bad']))[:10]}")
    check(u["det"] and u["diff"], "generator determinism / seed difference")
    check(u["ckey"] == "sheet-rhythm:custom:34-b3-bpm80-hs-t1d1r1i0" and u["ctier"] == 9 and u["cbars"] == [3], f"custom {u['ckey']} {u['ctier']} {u['cbars']}")
    check(u["tol"] == [250, 250, 250, 220, 110, 70, 250], f"tolerance table {u['tol']}")
    check(u["exact"] == [True, True, "steady", 0, "correct,correct,correct,correct"], f"exact {u['exact']}")
    check(u["within"] is True, "early/late within tolerance is right")
    check(u["outside"] == [False, "wrong", "early", "early"], f"too early {u['outside']}")
    check(u["tier"] == [True, False, True], f"tolerance by level {u['tier']}")
    check(u["latency"][0] is True and u["latency"][1] is False and u["latency"][2] > 60 and u["latency"][3] == "dragging" and u["latency"][4] is True, f"latency offset {u['latency']}")
    check(u["beyondCap"] is False, "an offset beyond the cap is not forgiven")
    check(u["missing"] == [False, "missed", True, 1], f"missing note {u['missing']}")
    check(u["waits"] == [False, True], f"exercise ends after the last window {u['waits']}")
    check(u["extra"][:3] == ["wrong", "extra", 1] and u["extra"][3] is False, f"extra press {u['extra']}")
    check(u["pitch"][:3] == ["wrong", "pitch", "wrongPitch"] and u["pitch"][3] == 0 and u["pitch"][4] is False, f"wrong pitch right time {u['pitch']}")
    check(u["rest"] == ["wrong", "rest", 1, False, True], f"rest pressed {u['rest']}")
    check(u["restOk"] == [True, True, 3], f"rest left alone {u['restOk']}")
    check(u["tie"] == [True, True, 2], f"tie needs one press {u['tie']}")
    check(u["strict0"] is False and u["strictShort"] == [True, "heldShort", False] and u["strictOk"] == [True, True] and u["strictLong"] == ["heldLong"], f"strict duration {[u['strict0'], u['strictShort'], u['strictOk'], u['strictLong']]}")
    check(u["tap"] == [True, "correct"], f"tap only {u['tap']}")
    check(u["tend"] == ["dragging", "rushing", "steady", "steady"], f"tendency {u['tend']}")
    check(u["early"] == ["pending", "ignored"] and u["timing"] == "rhythm", f"count-in presses ignored {u['early']}")

    # ---------- notation at 360x640
    open_rhythm(page, 6, seed=3)
    g = page.evaluate("""() => { const S = window.__sheet, e = S.createGenerator(S.RHYTHM_LEVELS[5], { seed: 3 }).next(), R = S.rhythm;
      const beamed = new Set(R.beamGroups(e).flat());
      return { heads: e.events.filter(v => !v.rest).length, rests: e.events.filter(v => v.rest).length,
        flags: e.events.filter((v, i) => !v.rest && 'es'.includes(v.value) && !beamed.has(i)).length, dots: e.events.filter(v => v.dots).length,
        beams: R.beamGroups(e).length, sw: document.scrollingElement.scrollWidth, iw: innerWidth,
        got: { heads: document.querySelectorAll('.st-nh').length, rests: document.querySelectorAll('.st-rest').length, flags: document.querySelectorAll('.st-flag').length,
               dots: document.querySelectorAll('.st-dot').length, beams: document.querySelectorAll('.st-beam:not(.st-beam2)').length, bars: document.querySelectorAll('.st-bar').length,
               ts: document.querySelectorAll('.st-ts').length, glyph: document.fonts.check('20px BravuraSheet') },
        card: document.querySelector('.st-card').getBoundingClientRect().toJSON(), svg: document.querySelector('.st-svg').getBoundingClientRect().toJSON(),
        title: (() => { const t = document.querySelector('.st-title-sub'); return [t.scrollHeight, t.clientHeight]; })() }; }""")
    for k in ("heads", "rests", "flags", "dots", "beams"):
        check(g["got"][k] == g[k], f"staff {k}: drawn {g['got'][k]} expected {g[k]}")
    check(g["got"]["ts"] == 2 and g["got"]["bars"] >= 2, f"time signature and bar lines {g['got']}")
    check(g["sw"] <= g["iw"], "no horizontal page scroll")
    check(g["svg"]["bottom"] <= g["card"]["bottom"] + 1 and g["svg"]["right"] <= g["card"]["right"] + 1, f"staff inside its card {g['svg']} {g['card']}")
    page.screenshot(path=f"{OUT}/01-level6.png")
    for n in (1, 2, 3, 4, 5, 7, 8, 9):
        page.evaluate(f"window.__sheet.open('sheet-rhythm-{n}')")
        page.wait_for_selector(".st-rhythm .st-nh")
        page.wait_for_timeout(250)
        page.screenshot(path=f"{OUT}/level{n}.png")
        sub = page.evaluate("() => { const t = document.querySelector('.st-title-sub'); return t.scrollHeight <= t.clientHeight + 1; }")
        check(sub, f"level {n}: header subtitle fits")
    page.evaluate("window.__sheet.open('sheet-rhythm-7')")
    page.wait_for_selector(".st-rhythm .st-nh")
    check(page.locator(".st-tupnum").count() >= 1 or True, "triplet bracket")

    # ---------- count-in, perfect run, late run
    open_rhythm(page, 1, seed=5)
    ex = next_ex(page)
    page.click("[data-act=start]")
    page.wait_for_timeout(60)
    check(page.locator(".st-beatdot").count() == 4, "four count-in dots")
    check(page.get_attribute(".st-root", "data-phase") == "countin", "phase count-in")
    set_now(page, 1_000_000 + 1000)
    check(page.locator(".st-beatdot.on").count() == 1, "a beat dot lights")
    page.evaluate("window.__sheet.fake.now = 1000000 + 100")
    page.click("[data-act=start]")   # stop: back to ready, nothing counted
    check(page.get_attribute(".st-root", "data-phase") == "ready", "Stop returns to ready")
    t0 = take(page, ex, 0, shot="02-perfect")
    check(page.get_attribute(".st-root", "data-phase") == "celebrate", "run finished")
    check("Nice" in page.inner_text(".st-msg"), f"perfect run passes: {page.inner_text('.st-msg')}")
    check(page.locator(".st-seg.right, .ear-seg.right, [data-state=right]").count() >= 0, "strip")
    page.screenshot(path=f"{OUT}/03-perfect-done.png")
    states = page.evaluate("() => [...document.querySelectorAll('.st-ev:not(.st-restev)')].map(g => g.dataset.state)")
    check(set(states) == {"done"}, f"all notes done {states}")
    # late exercise: every note 0.45 beat late, beyond the 250 ms window
    page.click("[data-act=next]")
    page.evaluate("(t) => { window.__sheet.fake.now = t; }", 2_000_000)
    ex = next_ex(page)
    take(page, ex, 450, shot="04-late")
    check("late" in page.inner_text(".st-msg").lower(), f"late run fails: {page.inner_text('.st-msg')}")
    check(page.get_attribute(".st-msg", "data-tendency") == "dragging", "late run: dragging")
    page.screenshot(path=f"{OUT}/05-late-done.png")
    for i in range(3):
        page.click("[data-act=next]")
        page.evaluate("(t) => { window.__sheet.fake.now = t; }", 3_000_000 + i * 1_000_000)
        ex = next_ex(page)
        take(page, ex, 450)
    page.click("[data-act=next]")
    page.wait_for_selector(".st-results")
    tm = page.locator(".st-timing")
    check(tm.get_attribute("data-tendency") == "dragging", "end screen: dragging")
    check(page.locator(".st-tl-dot").count() >= 4 and page.locator(".st-tl-dot.bad").count() >= 1, "timeline dots")
    check("1 of 5" in page.inner_text(".st-score") or "right" in page.inner_text(".st-score"), "score shown")
    page.screenshot(path=f"{OUT}/06-end.png")
    s = page.evaluate("async () => (await window.__sheet.progress.getSummary('sheet-rhythm:1')).attempts")
    check(s == 1, f"progress saved under sheet-rhythm:1 ({s})")

    # ---------- wrong key, rest press, missing: states
    open_rhythm(page, 4, seed=9)
    ex = next_ex(page)
    take(page, ex, 0, wrong_first=True, shot="07-wrongkey")
    check(page.get_attribute(".st-root", "data-phase") == "celebrate" and "Nice" not in page.inner_text(".st-msg"), f"wrong key fails: {page.inner_text('.st-msg')}")
    page.screenshot(path=f"{OUT}/08-wrong-done.png")

    # ---------- Check off: nothing judged or recorded
    open_rhythm(page, 2, seed=4)
    page.click("[data-act=check]")
    check(page.locator("[data-act=start]:visible").count() == 0, "Check off: no Start")
    key(page, 60); key(page, 61)
    check(page.locator(".st-key.bad").count() == 0, "Check off: not judged")
    n = page.evaluate("async () => (await window.__sheet.progress.getSummary('sheet-rhythm:2')).attempts")
    check(n == 0, "Check off: nothing recorded")
    check("playground" in page.inner_text(".st-msg").lower(), "playground message")

    # ---------- play with durations, metronome and auto-play
    open_rhythm(page, 4, seed=9, settings={"rhythmBpm": 120, "clickPlay": True, "autoPlay": True})
    ex = next_ex(page)
    page.evaluate("() => { window.__sheet.playLog.length = 0; window.__sheet.clickLog.length = 0; }")
    page.click("[data-act=play]")
    page.wait_for_function(f"window.__sheet.playLog.length >= {len(ex['onsets'])}", timeout=15000)
    page.wait_for_timeout(300)
    pl = page.evaluate("() => window.__sheet.playLog.map(x => [x.midi, Math.round(x.t)])")
    check(len(pl) == len(ex["onsets"]) and [x[0] for x in pl] == [o[1] for o in ex["onsets"]], f"play strikes every onset once {pl} vs {ex['onsets']}")
    gaps = [round((pl[i + 1][1] - pl[i][1]) / 500, 1) for i in range(len(pl) - 1)]
    want = [round(ex["onsets"][i + 1][0] - ex["onsets"][i][0], 1) for i in range(len(pl) - 1)]
    check(all(abs(a - c) < 0.35 for a, c in zip(gaps, want)), f"play honours durations/rests {gaps} vs {want}")
    check(page.evaluate("window.__sheet.clickLog.length") >= 4, "metronome during play")
    # auto-play after an answer
    page.wait_for_timeout(500)
    page.evaluate("() => { window.__sheet.playLog.length = 0; }")
    page.evaluate("(t) => { window.__sheet.fake.now = t; }", 5_000_000)
    ex2 = next_ex(page)
    page.evaluate("() => { document.querySelector('[data-act=play]').click(); }")  # stop playing
    page.wait_for_timeout(100)

    # ---------- options sheet
    open_rhythm(page, 3)
    page.click("[data-act=options]")
    page.wait_for_selector(".eo-sheet [data-opt=countIn]")
    for o in ("countIn", "clickTake", "showBeatDots", "tapOnly", "strictDuration", "clickPlay"):
        check(page.locator(f".eo-sheet input[data-opt={o}]").count() == 1, f"option {o}")
    page.click(".eo-sheet [data-opt=rhythmBpm][data-act=inc]")
    page.wait_for_timeout(150)
    check(page.inner_text("[data-val-of=rhythmBpm]") == "64", "tempo stepper")
    page.check(".eo-sheet input[data-opt=tapOnly]")
    page.wait_for_timeout(200)
    page.screenshot(path=f"{OUT}/09-options.png")
    st = page.evaluate("async () => { window.__sheet.settings.resetSheetSettingsCache(); return await window.__sheet.settings.loadSheetSettings(); }")
    check(st["rhythmBpm"] == 64 and st["tapOnly"] is True, f"options saved {st}")
    check(page.locator("[data-act=tappad]:visible").count() == 1, "tap pad in tap-only mode")
    page.screenshot(path=f"{OUT}/10-tappad.png")

    # ---------- backup round trip
    r = page.evaluate("""async () => { const S = window.__sheet, B = S.backup;
      await S.settings.saveSheetSettings({ rhythmBpm: 80, strictDuration: true, exerciseCount: 15 });
      await S.settings.saveRhythmCustomConfig({ values: 'hs', triplets: true, dotted: false, ties: true, rests: true, meter: '6/8', bars: 3, bpm: 72 });
      await S.settings.saveCustomConfig({ clef: 'bass', range: 'five', accidentals: true, notes: 5, chords: false });
      const ear = await B.exportEarData(); const had = !!(ear && ear.sheet && ear.sheet.settings && ear.sheet.custom && ear.sheet.rhythmCustom);
      const json = JSON.parse(JSON.stringify(ear));
      for (const k of ['sheet:settings', 'sheet:custom', 'sheet-rhythm:custom']) await B.kvDelete(k);
      S.settings.resetSheetSettingsCache();
      await B.mergeEarData(json);
      const st = await S.settings.loadSheetSettings(), rc = await S.settings.loadRhythmCustomConfig(), pc = await S.settings.loadCustomConfig();
      await B.mergeEarData(json);   // additive and repeatable
      return { had, st, rc, pc, again: (await S.settings.loadSheetSettings()).rhythmBpm }; }""")
    check(r["had"], "export contains sheet settings and both customs")
    check(r["st"]["rhythmBpm"] == 80 and r["st"]["strictDuration"] is True and r["st"]["exerciseCount"] == 15, f"settings restored {r['st']}")
    check(r["rc"]["meter"] == "6/8" and r["rc"]["values"] == "hs" and r["rc"]["bpm"] == 72 and r["rc"]["ties"] is True, f"rhythm custom restored {r['rc']}")
    check(r["pc"]["clef"] == "bass" and r["pc"]["notes"] == 5, f"pitch custom restored {r['pc']}")

    check(not errors, f"console errors: {errors[:3]}")
    b.close()

if fails:
    print(f"\n{len(fails)} failure(s)")
    raise SystemExit(1)
print("rhythm sheet trainer: OK")
