"""Training area end to end (#/train): home, ear sessions (intervals/chords/custom), options, results, progress, sheet
trainer wiring, routes. Seeded via #/train?seed=N (window.__earSession gives the current question).
Screenshots in $OUT_DIR (default /tmp/ear-flow). Usage: python3 tests/run.py ear"""
import io, json, os, zipfile
from playwright.sync_api import sync_playwright

BASE = os.environ.get("APP_URL", "http://localhost:4173/").rstrip("/") + "/"
OUT = os.environ.get("OUT_DIR", "/tmp/ear-flow")
os.makedirs(OUT, exist_ok=True)
fails, errors = [], []

def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok: fails.append(msg)

def new_page(ctx):
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"pageerror {e}"))
    pg.on("console", lambda m: errors.append("console " + m.text[:200]) if m.type == "error" else None)
    return pg

def home(pg, seed=3):
    pg.goto(BASE + f"#/train?seed={seed}")
    pg.wait_for_selector(".tr-chip[data-level='1']")
    pg.wait_for_timeout(300)

def open_level(pg, section, level):
    pg.click(f".tr-chip[data-section={section}][data-level='{level}']")
    pg.wait_for_selector(".es-root .ear-wheel .wedge", timeout=15000)

def ready(pg):
    pg.wait_for_function("window.__earSession && window.__earSession.phase()==='asking' && !document.querySelector('.ear-wheel.locked')", timeout=15000)

def answer(pg, right=True):
    ready(pg)
    q = pg.evaluate("window.__earSession.question()")
    ids = pg.evaluate("[...document.querySelectorAll('.ear-wheel .wedge')].map(w => w.dataset.id)")
    pick = q["itemId"] if right else next(i for i in ids if i != q["itemId"])
    pg.click(f".ear-wheel .wedge[data-id='{pick}']")
    pg.wait_for_function("window.__earSession.phase()==='answered'")
    return q

def next_(pg):
    pg.click("[data-act=next]")

def run_round(pg, plan):
    for i, c in enumerate(plan):
        answer(pg, c == "r")
        if i < len(plan) - 1: next_(pg)
        else: pg.click("[data-act=next]")
    pg.wait_for_selector(".rs-root", timeout=10000)
    pg.wait_for_timeout(1300)

def set_count(pg, n):
    """Options sheet from the home gear: exercise count down to n (steps of 5)."""
    pg.click(".tr-gear"); pg.wait_for_selector(".eo-sheet")
    for _ in range(12):
        v = int(pg.inner_text("[data-val-of=exerciseCount]").split()[0])
        if v == n: break
        pg.click(f"[data-opt=exerciseCount][data-act={'dec' if v > n else 'inc'}]")
        pg.wait_for_timeout(60)
    pg.keyboard.press("Escape"); pg.mouse.click(180, 60); pg.wait_for_timeout(200)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")

def cmp_text(pg): return pg.inner_text(".rs-compare")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2)
    pg = new_page(ctx)

    # ---------- header button: library only ----------
    pg.goto(BASE); pg.wait_for_selector(".topbar")
    check(pg.locator(".topbar .train-btn").count() == 1, "library header has the ear button")
    check(pg.evaluate("document.scrollingElement.scrollWidth <= innerWidth"), "library header fits 360 px")
    pg.screenshot(path=f"{OUT}/library-360.png")
    pg.click("text=Add sample score"); pg.wait_for_selector(".lib-card, .score-row, [data-id]", timeout=10000)
    pg.wait_for_timeout(500)
    pg.evaluate("location.hash = '#/train'"); pg.wait_for_selector(".tr-root .tr-chip")
    check(pg.locator(".topbar .train-btn").count() == 0 and pg.locator(".topbar").count() == 0, "no library header in the training area")
    pg.go_back(); pg.wait_for_selector(".topbar")

    # ---------- home ----------
    home(pg)
    check(pg.inner_text(".ear-title") == "Training", "home title")
    check(pg.locator(".tr-card").count() == 4, "four section cards")
    check(pg.locator(".tr-chip[data-section=intervals]").count() == 7 and pg.locator(".tr-chip[data-section=sheet]").count() == 11, "chips: 6+custom intervals, 10+custom sheet")
    # one suggested-next marker per GROUP: Intervals 1, Chords 1, Sheet reading 2 (Pitch + Rhythm), Progressions 1
    nexts = {c: pg.locator(f".tr-card[data-card={c}] .tr-chip.next").count() for c in ("intervals", "chords", "sheet", "progressions")}
    check(nexts == {"intervals": 1, "chords": 1, "sheet": 2, "progressions": 1} and pg.locator(".tr-chip.next").count() == 5, f"one 'next' marker per group on a fresh install: {nexts}")
    pg.screenshot(path=f"{OUT}/home-360.png", full_page=True)
    check(pg.evaluate("document.scrollingElement.scrollWidth <= innerWidth"), "home has no horizontal scroll")

    # ---------- intervals level 1, full 10-question round ----------
    open_level(pg, "intervals", 1)
    check(pg.evaluate("location.hash").startswith("#/train/intervals/1"), "session route")
    check(pg.locator(".ear-wheel .wedge").count() == 3, "level 1 wheel has 3 wedges")
    check(pg.inner_text(".ear-strip-text") == "1 of 10", "progress text '1 of 10'")
    pg.screenshot(path=f"{OUT}/question-360.png")
    plan = "rwrrrrrrrr"
    for i, c in enumerate(plan):
        q = answer(pg, c == "r")
        if i == 0:
            pg.wait_for_timeout(900)
            check(pg.locator(".ear-wheel .wedge.state-right").count() == 1 and pg.locator(".ear-wheel .wedge.state-dim").count() == 2, "right answer: 1 right, others dim")
            check(pg.locator(".ear-seg.right").count() == 1, "strip segment right")
            check(pg.locator(".ear-sheet-name").count() >= 2, "sheet reveals note names")
            check(len(pg.inner_text(".ear-sheet-caption")) > 3, "sheet caption: " + pg.inner_text(".ear-sheet-caption"))
            check(pg.locator("[data-act=next]").is_visible(), "Next pill visible")
            pg.screenshot(path=f"{OUT}/answered-360.png")
        if i == 1:
            pg.wait_for_timeout(900)
            check(pg.locator(".ear-wheel .wedge.state-wrong").count() == 1 and pg.locator(".ear-wheel .wedge.state-missed").count() == 1, "wrong: wrong + missed wedge")
            check(pg.locator(".ear-seg.wrong").count() == 1, "strip segment wrong")
        if i < 9: next_(pg)
        if i in (1, 2, 3):
            # regression: the wheel stays centred on the replay button after consecutive question swaps (same item set = spin only)
            pg.wait_for_function("window.__earSession.phase()==='asking' && document.getAnimations().length === 0", timeout=8000)
            m = pg.evaluate("""() => { const d = document.querySelector('.ear-wheel .center .disc').getBoundingClientRect(); let l=1e9,t=1e9,r=-1e9,b=-1e9;
              for (const s of document.querySelectorAll('.ear-wheel .shape')) { const x = s.getBoundingClientRect(); l=Math.min(l,x.left); t=Math.min(t,x.top); r=Math.max(r,x.right); b=Math.max(b,x.bottom); }
              return { dx: (l+r)/2-(d.left+d.right)/2, dy: (t+b)/2-(d.top+d.bottom)/2, w: r-l, l, r, b, iw: innerWidth, ih: innerHeight }; }""")
            check(abs(m["dx"]) <= 1 and abs(m["dy"]) <= 1 and m["w"] > 240 and m["l"] >= 0 and m["r"] <= m["iw"] and m["b"] <= m["ih"], f"question {i+2}: wheel centred on the button {m}")
            if i == 2: pg.screenshot(path=f"{OUT}/question3-centred-360.png")
        if i == 9:
            check(pg.inner_text("[data-act=next]") == "See results", "last question: 'See results'")
            next_(pg)
    pg.wait_for_selector(".rs-root"); pg.wait_for_timeout(1500)
    check(pg.inner_text(".rs-score").replace("\n", "").replace(" ", "") == "9/10", "score 9 / 10: " + pg.inner_text(".rs-score"))
    check(pg.get_attribute(".rs-stars", "data-stars") == "2", "2 stars at 90 %")
    check("First time" in cmp_text(pg), "first time comparison")
    check(pg.locator(".rs-mix li").count() == 1 and "heard as" in pg.inner_text(".rs-mix li"), "mixed-up pair listed: " + pg.inner_text(".rs-mix"))
    check(pg.locator("[data-act=again]").count() == 1 and pg.locator("[data-act=back]").count() == 1 and pg.locator("[data-act=next-level]").count() == 1, "results buttons")
    pg.screenshot(path=f"{OUT}/results-first-360.png")
    # Again -> perfect run: better
    pg.click("[data-act=again]"); pg.wait_for_selector(".rs-root", state="detached")
    run_round(pg, "r" * 10)
    check("Better than last time: 9 → 10" in cmp_text(pg), "better: " + cmp_text(pg))
    check("New best" in pg.inner_text(".rs-root") and pg.get_attribute(".rs-stars", "data-stars") == "3", "new best + 3 stars")
    check(pg.locator(".rs-confetti i").count() > 5, "confetti when improved")
    pg.screenshot(path=f"{OUT}/results-better-360.png")
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    pg.wait_for_function("document.querySelector(\".tr-chip[data-section=intervals][data-level='1']\").dataset.stars === '3'")
    check("Last 10/10" in pg.inner_text(".tr-card[data-card=intervals] .tr-last") and "2 tries" in pg.inner_text(".tr-card[data-card=intervals] .tr-last"), "home last line: " + pg.inner_text(".tr-card[data-card=intervals] .tr-last"))
    check("next" in (pg.get_attribute(".tr-chip.next[data-section=intervals]", "aria-label") or "") and pg.get_attribute(".tr-chip.next[data-section=intervals]", "data-level") == "2", "next marker moved to level 2")
    pg.screenshot(path=f"{OUT}/home-after-360.png", full_page=True)
    check(pg.evaluate("location.hash") .startswith("#/train"), "back to training route")

    # ---------- options: exercise count 5, then worse / same on chords level 2 ----------
    set_count(pg, 5)
    open_level(pg, "chords", 2)
    check(pg.locator(".ear-wheel .wedge").count() == 3, "chords level 2: 3 wedges (seventh chords)")
    check(pg.inner_text(".ear-strip-text") == "1 of 5", "exercise count 5 shortens the session")
    pg.screenshot(path=f"{OUT}/chords-360.png")
    for i in range(5):
        answer(pg, True)
        if i == 4: break
        next_(pg)
    pg.screenshot(path=f"{OUT}/chords-answered-360.png")
    next_(pg); pg.wait_for_selector(".rs-root"); pg.wait_for_timeout(1000)
    check("First time" in cmp_text(pg), "chords first time")
    pg.click("[data-act=again]"); pg.wait_for_selector(".rs-root", state="detached")
    run_round(pg, "rrrww")
    check("A bit lower than last time: 5 → 3" in cmp_text(pg), "worse: " + cmp_text(pg))
    check(pg.locator(".rs-confetti").count() == 0, "no confetti when worse")
    pg.click("[data-act=again]"); pg.wait_for_selector(".rs-root", state="detached")
    run_round(pg, "rrrww")
    check("Same as last time" in cmp_text(pg), "same: " + cmp_text(pg))
    pg.screenshot(path=f"{OUT}/results-same-360.png")

    # ---------- options inside a session: auto-advance, hide sheet, guitar ----------
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    open_level(pg, "intervals", 2)
    pg.click("[data-act=options]"); pg.wait_for_selector(".eo-sheet")
    pg.screenshot(path=f"{OUT}/options-360.png")
    pg.check("input[data-opt=autoAdvance]")
    pg.click("[data-opt=instrument][data-val=guitar]")
    pg.wait_for_timeout(400)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")
    ready(pg)
    plays0 = pg.evaluate("window.__earSession.audio.stats.plays")
    pg.click(".ear-wheel .center"); pg.wait_for_timeout(500)
    check(pg.evaluate("window.__earSession.audio.stats.plays") > plays0, "centre replays (guitar engine)")
    answer(pg, True)
    pg.wait_for_function("window.__earSession.question() && window.__earSession.question().index === 1 && window.__earSession.phase()==='asking'", timeout=8000)
    check(True, "auto-advance moved on after a correct answer")
    # wrong answers never auto-advance
    answer(pg, False); pg.wait_for_timeout(2300)
    check(pg.evaluate("window.__earSession.phase()") == "answered", "no auto-advance after a wrong answer")
    pg.click("[data-act=options]"); pg.wait_for_selector(".eo-sheet")
    pg.check("input[data-opt=hideSheet]"); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")
    check(pg.locator(".es-sheet").is_hidden() and pg.locator(".es-plain").is_visible(), "hide sheet: staff gone, text caption stays")
    check(len(pg.inner_text(".es-plain .cap")) > 3, "caption text: " + pg.inner_text(".es-plain .cap"))
    pg.screenshot(path=f"{OUT}/hidesheet-360.png")
    # exit confirm
    pg.click("[data-act=exit]"); pg.wait_for_selector(".es-confirm")
    pg.screenshot(path=f"{OUT}/confirm-360.png")
    pg.click("[data-act=stay]")
    check(pg.locator(".es-confirm").count() == 0 and pg.locator(".es-root").count() == 1, "'Keep practising' stays")
    pg.click("[data-act=exit]"); pg.click("[data-act=leave]")
    pg.wait_for_selector(".tr-chip[data-level='1']")
    check(pg.evaluate("location.hash") == "#/train?seed=3", "left the session to the home: " + pg.evaluate("location.hash"))
    # restore options for later steps
    pg.click(".tr-gear"); pg.wait_for_selector(".eo-sheet")
    pg.uncheck("input[data-opt=autoAdvance]"); pg.uncheck("input[data-opt=hideSheet]")
    pg.evaluate("document.querySelectorAll('.eo-scrim,.eo-sheet').forEach(n => n.remove())")

    # ---------- refresh / back inside a session ----------
    open_level(pg, "intervals", 1)
    pg.reload(); pg.wait_for_selector(".tr-chip[data-level='1']")
    check(pg.evaluate("location.hash") == "#/train?seed=3" and pg.locator(".es-root").count() == 0, "refresh in a session returns to the home")
    open_level(pg, "intervals", 1)
    pg.go_back(); pg.wait_for_selector(".tr-chip[data-level='1']")
    check(pg.locator(".es-root").count() == 0, "browser back from a session returns to the home")
    # leaving straight away needs no confirm
    open_level(pg, "intervals", 1); pg.click("[data-act=exit]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    check(True, "exit before answering: no confirm")

    # ---------- custom chapter (intervals) ----------
    pg.click(".tr-chip.custom[data-section=intervals]"); pg.wait_for_selector(".eo-sheet .ec-grid")
    pg.screenshot(path=f"{OUT}/custom-360.png")
    pg.click("[data-preset=thirds]"); pg.click("[data-act=start]")
    pg.wait_for_selector(".es-root .ear-wheel .wedge")
    check(pg.locator(".ear-wheel .wedge").count() == 2, "custom selection: 2 wedges")
    run_round(pg, "rrrrr")
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    pg.wait_for_function("document.querySelector('.tr-chip.custom[data-section=intervals]').dataset.stars === '3'")
    check(True, "custom chip shows its stars")

    # ---------- sheet reading wiring ----------
    open_level_sheet = lambda lv: (pg.click(f".tr-chip[data-section=sheet][data-level='{lv}']"), pg.wait_for_selector(".st-root", timeout=15000))
    open_level_sheet(1)
    h = pg.evaluate("document.querySelector('.st-root').getBoundingClientRect().height")
    check(h > 400, f"sheet trainer fills the screen ({h:.0f} px)")
    pg.screenshot(path=f"{OUT}/sheet-session-360.png")
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")
    check(pg.locator(".st-root").count() == 0, "sheet exit returns to the home")
    pg.click(".tr-chip.custom[data-section=sheet]"); pg.wait_for_selector(".eo-sheet")
    pg.click("[data-act=start]"); pg.wait_for_selector(".st-root", timeout=15000)
    check(pg.evaluate("location.hash").startswith("#/train/sheet/custom"), "sheet custom route")
    pg.click("[data-act=back]"); pg.wait_for_selector(".tr-chip[data-level='1']")

    # ---------- backup covers the sheet settings ----------
    pg.goto(BASE + "#/ear-dev"); pg.reload(); pg.wait_for_function("window.__ear && window.__ear.ready && window.__ear.progress", timeout=30000)
    data = pg.evaluate("() => window.__ear.progress.backup.export()")
    z = zipfile.ZipFile(io.BytesIO(bytes(data)))
    lib = json.loads(z.read([n for n in z.namelist() if n.endswith("library.json")][0]))
    check("sheet" in lib.get("ear", {}) and "custom" in lib["ear"]["sheet"], "backup contains sheet custom config: " + str(list(lib.get("ear", {}).get("sheet", {}))))

    # ---------- 390 x 844 screenshots ----------
    ctx2 = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    pg2 = new_page(ctx2)
    pg2.goto(BASE); pg2.wait_for_selector(".topbar"); pg2.screenshot(path=f"{OUT}/library-390.png")
    home(pg2); pg2.screenshot(path=f"{OUT}/home-390.png", full_page=True)
    open_level(pg2, "intervals", 5); ready(pg2); pg2.wait_for_timeout(600); pg2.screenshot(path=f"{OUT}/question-390.png")
    answer(pg2, False); pg2.wait_for_timeout(1200); pg2.screenshot(path=f"{OUT}/answered-390.png")
    pg2.close()

    check(not errors, f"no console errors: {errors[:4]}")
    b.close()

print("\nFAILED: %d" % len(fails) if fails else "\nALL OK")
raise SystemExit(1 if fails else 0)
