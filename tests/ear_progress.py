"""Ear trainer: settings, progress, options sheet, custom chooser, backup round trip. Runs at #/ear-dev.

Usage: APP_URL=http://localhost:4320/ python3 -I tests/ear_progress.py [screenshot-dir]
"""
import io
import json
import os
import sys
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4320/").rstrip("/") + "/#/ear-dev"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/ear-progress-test")
OUT.mkdir(parents=True, exist_ok=True)
fails = []
errors = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        fails.append(msg)


def eq(a, b, msg):
    check(a == b, f"{msg}: {a!r}" + ("" if a == b else f" (expected {b!r})"))


def new_page(ctx):
    pg = ctx.new_page()
    pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.goto(URL)
    pg.wait_for_function("window.__ear && window.__ear.ready && window.__ear.progress", timeout=30000)
    return pg


def res(key, correct, total, date):
    return {"key": key, "date": date, "correct": correct, "total": total, "mistakes": []}


SAVE = "r => window.__ear.progress.saveResult(r)"
GET = "k => window.__ear.progress.getSummary(k)"
LOAD = "() => window.__ear.progress.settings.loadSettings()"
SAVES = "p => window.__ear.progress.settings.saveSettings(p)"

ITEMS = [
    {"id": "m2", "section": "intervals", "name": "Minor 2nd", "short": "m2", "semitones": [0, 1], "colorSlot": 0},
    {"id": "m3", "section": "intervals", "name": "Minor 3rd", "short": "m3", "semitones": [0, 3], "colorSlot": 1},
    {"id": "M3", "section": "intervals", "name": "Major 3rd", "short": "M3", "semitones": [0, 4], "colorSlot": 2},
    {"id": "P4", "section": "intervals", "name": "Perfect 4th", "short": "P4", "semitones": [0, 5], "colorSlot": 3},
    {"id": "TT", "section": "intervals", "name": "Tritone", "short": "TT", "semitones": [0, 6], "colorSlot": 4},
    {"id": "P5", "section": "intervals", "name": "Perfect 5th", "short": "P5", "semitones": [0, 7], "colorSlot": 5},
    {"id": "m7", "section": "intervals", "name": "Minor 7th", "short": "m7", "semitones": [0, 10], "colorSlot": 6},
    {"id": "M7", "section": "intervals", "name": "Major 7th", "short": "M7", "semitones": [0, 11], "colorSlot": 7},
    {"id": "P8", "section": "intervals", "name": "Octave", "short": "P8", "semitones": [0, 12], "colorSlot": 0},
]
CHORDS = [
    {"id": "maj", "section": "chords", "name": "Major triad", "short": "maj", "semitones": [0, 4, 7], "colorSlot": 0},
    {"id": "min", "section": "chords", "name": "Minor triad", "short": "min", "semitones": [0, 3, 7], "colorSlot": 1},
    {"id": "dim", "section": "chords", "name": "Diminished", "short": "dim", "semitones": [0, 3, 6], "colorSlot": 2},
    {"id": "dom7", "section": "chords", "name": "Dominant 7th", "short": "7", "semitones": [0, 4, 7, 10], "colorSlot": 3},
    {"id": "maj7", "section": "chords", "name": "Major 7th", "short": "maj7", "semitones": [0, 4, 7, 11], "colorSlot": 4},
]

with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe)
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, accept_downloads=True)
    pg = new_page(ctx)

    # ---------- settings ----------
    d = pg.evaluate(LOAD)
    eq(d, {"exerciseCount": 10, "tempoBpm": 72, "instrument": "piano", "intervalPlay": "ascending", "chordPlay": "block",
           "inversions": False, "register": "middle", "sameKeyChance": 0.33, "wheelLabels": "short", "autoAdvance": False,
           "vibrate": True, "hideSheet": False}, "defaults")
    eq(pg.evaluate("() => window.__ear.progress.settings.getSettings().tempoBpm"), 72, "getSettings sync")
    s = pg.evaluate(SAVES, {"exerciseCount": 999, "tempoBpm": 1, "sameKeyChance": 7})
    eq((s["exerciseCount"], s["tempoBpm"], s["sameKeyChance"]), (50, 40, 1), "clamped high/low")
    s = pg.evaluate(SAVES, {"exerciseCount": -3, "tempoBpm": 500, "sameKeyChance": -1, "instrument": "banjo", "register": "high"})
    eq((s["exerciseCount"], s["tempoBpm"], s["sameKeyChance"], s["instrument"], s["register"]), (5, 160, 0, "piano", "high"), "clamped other way, unknown value -> default")
    # garbage in storage falls back on load
    pg.evaluate("""async () => { const {db} = await import('/src/library/db.ts'); await db.kv.put({key:'ear:settings', value:{exerciseCount:'x', tempoBpm:99, hideSheet:'yes', vibrate:false}}); }""") if False else None
    got = pg.evaluate("""() => new Promise(res => { const r = indexedDB.open('sheet-music-player'); r.onsuccess = () => { const tx = r.result.transaction('kv','readwrite');
        tx.objectStore('kv').put({key:'ear:settings', value:{exerciseCount:'x', tempoBpm:99, hideSheet:'yes', vibrate:false, instrument:'guitar'}}); tx.oncomplete = () => { r.result.close(); res(1); }; }; })""")
    pg.reload()
    pg.wait_for_function("window.__ear && window.__ear.progress")
    s = pg.evaluate(LOAD)
    eq((s["exerciseCount"], s["tempoBpm"], s["hideSheet"], s["vibrate"], s["instrument"]), (10, 99, False, False, "guitar"), "garbage fields fall back to defaults, valid kept")
    got = pg.evaluate("""async () => { const evs = []; const off = window.__ear.progress.settings.onSettingsChanged(s => evs.push(s.tempoBpm));
        await window.__ear.progress.settings.saveSettings({tempoBpm: 60}); off(); await window.__ear.progress.settings.saveSettings({tempoBpm: 61}); return evs; }""")
    eq(got, [60], "onSettingsChanged fires, unsubscribe works")
    pg.evaluate(SAVES, {"exerciseCount": 10, "tempoBpm": 72, "vibrate": True, "instrument": "piano", "register": "middle", "sameKeyChance": 0.33})
    # custom selection
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('intervals')"), None, "no custom selection yet")
    pg.evaluate("() => window.__ear.progress.settings.saveCustomSelection('intervals', ['M3','P5'])")
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('intervals')"), ["M3", "P5"], "custom selection saved")
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('chords')"), None, "custom selection per section")

    # ---------- progress ----------
    pg.evaluate("() => window.__ear.progress.clearProgress()")
    pg.evaluate("() => { window.__evt = 0; window.addEventListener('ear-progress-changed', () => window.__evt++); }")
    K = "intervals:1"
    c = pg.evaluate(SAVE, res(K, 6, 10, "2026-01-01T10:00:00Z"))
    eq((c["kind"], c["deltaPercent"], c["isBest"]), ("first", 0, True), "first result")
    c = pg.evaluate(SAVE, res(K, 8, 10, "2026-01-02T10:00:00Z"))
    eq((c["kind"], c["deltaPercent"], c["isBest"], c["previous"]["correct"]), ("better", 20, True, 6), "better + best")
    c = pg.evaluate(SAVE, res(K, 7, 10, "2026-01-03T10:00:00Z"))
    eq((c["kind"], c["deltaPercent"], c["isBest"]), ("worse", -10, False), "worse, not best")
    c = pg.evaluate(SAVE, res(K, 14, 20, "2026-01-04T10:00:00Z"))
    eq((c["kind"], c["deltaPercent"], c["isBest"]), ("same", 0, False), "same percent with another total; equal to best is not a new best")
    c = pg.evaluate(SAVE, res(K, 9, 10, "2026-01-05T10:00:00Z"))
    eq((c["kind"], c["deltaPercent"], c["isBest"]), ("better", 20, True), "new best")
    eq(pg.evaluate("() => window.__evt"), 5, "'ear-progress-changed' emitted per save")
    sm = pg.evaluate(GET, K)
    eq((sm["attempts"], sm["best"]["percent"], sm["stars"], sm["last"]["correct"], len(sm["recent"])), (5, 90, 2, 9, 5), "summary")
    eq(sm["recent"][0]["date"], "2026-01-05T10:00:00Z", "recent newest first")
    # key isolation
    c = pg.evaluate(SAVE, res("chords:1", 3, 10, "2026-01-06T10:00:00Z"))
    eq((c["kind"], c["isBest"]), ("first", True), "other key starts fresh")
    eq(pg.evaluate(GET, "chords:1")["stars"], 0, "30 % = 0 stars")
    eq(pg.evaluate(GET, "chords:2"), {"key": "chords:2", "attempts": 0, "recent": [], "stars": 0}, "unknown key summary")
    # stars
    eq(pg.evaluate("() => [0,59.9,60,79.9,80,99,100].map(window.__ear.progress.computeStars)"), [0, 0, 1, 1, 2, 2, 3], "stars thresholds")
    # cap at 20 + best survives
    pg.evaluate("""async () => { for (let i = 0; i < 25; i++) await window.__ear.progress.saveResult({key:'intervals:9', date:'2026-02-'+String(i+1).padStart(2,'0')+'T00:00:00Z', correct: i === 0 ? 10 : 5, total: 10, mistakes: []}); }""")
    sm = pg.evaluate(GET, "intervals:9")
    eq((sm["attempts"], len(sm["recent"]), sm["recent"][0]["date"][:10], sm["best"]["percent"]), (20, 20, "2026-02-25", 100), "cap 20 newest; best kept")
    # suggestNext
    pg.evaluate("() => window.__ear.progress.clearProgress()")
    pg.evaluate("""async () => { const s = window.__ear.progress.saveResult; await s({key:'intervals:1',date:'2026-03-01',correct:9,total:10,mistakes:[]});
        await s({key:'intervals:2',date:'2026-03-01',correct:7,total:10,mistakes:[]}); await s({key:'chords:1',date:'2026-03-01',correct:2,total:10,mistakes:[]}); }""")
    sn = "l => window.__ear.progress.suggestNext('intervals', l)"
    eq(pg.evaluate(sn, ["intervals:1", "intervals:2", "intervals:3"]), "intervals:2", "suggest: first under 80 %")
    eq(pg.evaluate(sn, ["intervals-1", "intervals-2", "intervals-3"]), "intervals-2", "suggest with level ids")
    eq(pg.evaluate(sn, ["intervals:1", "intervals:3"]), "intervals:3", "suggest: first never tried")
    eq(pg.evaluate(sn, ["intervals:1"]), None, "suggest: none when all >= 80 %")
    allS = pg.evaluate("() => window.__ear.progress.getAllSummaries()")
    eq(sorted(allS), ["chords:1", "intervals:1", "intervals:2"], "getAllSummaries keys")
    pg.evaluate("() => window.__ear.progress.clearProgress('intervals')")
    eq(sorted(pg.evaluate("() => window.__ear.progress.getAllSummaries()")), ["chords:1"], "clearProgress(section)")
    # persistence
    pg.reload()
    pg.wait_for_function("window.__ear && window.__ear.progress")
    eq(pg.evaluate(GET, "chords:1")["attempts"], 1, "progress persists after reload")
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('intervals')"), ["M3", "P5"], "custom selection persists")
    pg.evaluate("() => window.__ear.progress.clearProgress()")
    eq(pg.evaluate("() => window.__ear.progress.getAllSummaries()"), {}, "clearProgress()")

    # ---------- options sheet ----------
    def open_opts(section):
        pg.evaluate("s => { window.__changed = []; window.__ear.progress.openEarOptions({section: s, onChanged: v => window.__changed.push(v)}); }", section)
        pg.wait_for_selector(".eo-sheet .eo-title")
        pg.wait_for_timeout(250)

    def stored():
        pg.wait_for_timeout(150)
        return pg.evaluate(LOAD)

    pg.evaluate(SAVES, {"exerciseCount": 10, "tempoBpm": 72})
    open_opts("intervals")
    pg.screenshot(path=str(OUT / "options-intervals-360x640.png"))
    sh = pg.locator(".eo-sheet")
    box = sh.bounding_box()
    check(box["x"] >= 0 and box["x"] + box["width"] <= 360.5, f"sheet fits 360 px: {box}")
    check(sh.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "no horizontal overflow at 360 px")
    small = pg.eval_on_selector_all(".eo-sheet button, .eo-sheet label.eo-toggle", "es => es.filter(e => e.getBoundingClientRect().height < 47.5).map(e => e.textContent.trim())")
    check(not [s_ for s_ in small if s_ != "Reset to defaults" or False], f"touch targets >= 48 px (small: {small})")
    check(pg.locator("[data-opt=chordPlay]").count() == 0 and pg.locator("[data-opt=intervalPlay]").count() == 4, "intervals section shows interval play only")

    pg.click("[data-opt=exerciseCount][data-act=inc]")
    eq(stored()["exerciseCount"], 15, "count +5")
    pg.click("[data-opt=exerciseCount][data-act=dec]")
    pg.click("[data-opt=exerciseCount][data-act=dec]")
    eq(stored()["exerciseCount"], 5, "count -5 -5")
    check(pg.locator("[data-opt=exerciseCount][data-act=dec]").is_disabled(), "count stepper stops at 5")
    pg.click("[data-opt=tempoBpm][data-act=inc]")
    eq(stored()["tempoBpm"], 76, "tempo +4")
    check("medium" in pg.inner_text("[data-val-of=tempoBpm]") and "76 BPM" in pg.inner_text("[data-val-of=tempoBpm]"), "tempo label medium")
    for _ in range(9):
        pg.click("[data-opt=tempoBpm][data-act=inc]")
    check("fast" in pg.inner_text("[data-val-of=tempoBpm]"), f"tempo label fast ({stored()['tempoBpm']})")
    for _ in range(15):
        pg.click("[data-opt=tempoBpm][data-act=dec]")
    check("slow" in pg.inner_text("[data-val-of=tempoBpm]"), f"tempo label slow ({stored()['tempoBpm']})")
    for opt, val in [("instrument", "guitar"), ("register", "high"), ("intervalPlay", "mixed"), ("intervalPlay", "descending"), ("wheelLabels", "full")]:
        pg.click(f"[data-opt={opt}][data-val={val}]")
        eq(stored()[opt], val, f"{opt} = {val}")
        check(pg.get_attribute(f"[data-opt={opt}][data-val={val}]", "aria-pressed") == "true", f"{opt} {val} shown pressed")
    for val, exp in [("0.1", 0.1), ("0.6", 0.6), ("0.33", 0.33)]:
        pg.click(f"[data-opt=sameKeyChance][data-val='{val}']")
        eq(stored()["sameKeyChance"], exp, f"same-key chance {val}")
    for opt in ["autoAdvance", "vibrate", "hideSheet"]:
        before = stored()[opt]
        pg.click(f"input[data-opt={opt}]", force=True) if False else pg.locator(f"label.eo-toggle:has(input[data-opt={opt}])").click()
        eq(stored()[opt], not before, f"toggle {opt}")
    check(len(pg.evaluate("() => window.__changed")) >= 15, "onChanged called for every change")
    after = stored()
    pg.reload()
    pg.wait_for_function("window.__ear && window.__ear.progress")
    eq(stored(), after, "options persist after reload")
    open_opts("chords")
    check(pg.locator("[data-opt=chordPlay]").count() == 3 and pg.locator("input[data-opt=inversions]").count() == 1, "chords section shows chord play + inversions")
    pg.screenshot(path=str(OUT / "options-chords-360x640.png"))
    pg.click("[data-opt=chordPlay][data-val=both]")
    pg.locator("label.eo-toggle:has(input[data-opt=inversions])").click()
    s = stored()
    eq((s["chordPlay"], s["inversions"]), ("both", True), "chord options")
    pg.click("[data-act=reset]")
    eq(stored(), pg.evaluate("() => window.__ear.progress.settings.DEFAULT_SETTINGS"), "reset to defaults")
    check(pg.get_attribute("[data-opt=instrument][data-val=piano]", "aria-pressed") == "true", "reset updates the display")
    # scrolls inside the sheet in landscape
    pg.set_viewport_size({"width": 640, "height": 320})
    pg.wait_for_timeout(300)
    pg.screenshot(path=str(OUT / "options-landscape.png"))
    check(pg.locator(".eo-sheet").evaluate("e => e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY !== 'visible'"), "sheet scrolls in landscape")
    check(pg.locator(".eo-sheet").bounding_box()["y"] >= 0, "sheet top not cut off in landscape")
    pg.set_viewport_size({"width": 360, "height": 640})
    # close via the handle
    pg.click(".eo-sheet .sheet-drag")
    pg.wait_for_selector(".eo-sheet", state="detached", timeout=3000)
    check(pg.locator(".eo-scrim").count() == 0, "handle tap closes sheet and scrim")
    open_opts("intervals")
    pg.mouse.click(180, 20)
    pg.wait_for_selector(".eo-sheet", state="detached", timeout=3000)
    check(True, "scrim tap closes sheet")

    # ---------- custom chooser ----------
    def open_chooser(section, items, initial):
        pg.evaluate("a => { window.__started = null; window.__ear.progress.openCustomChooser({section: a.s, items: a.items, initial: a.initial, onStart: ids => { window.__started = ids; }}); }",
                    {"s": section, "items": items, "initial": initial})
        pg.wait_for_selector(".eo-sheet .ec-grid")
        pg.wait_for_timeout(250)

    def selected():
        return pg.eval_on_selector_all(".ec-chip[aria-pressed=true]", "es => es.map(e => e.dataset.id)")

    open_chooser("intervals", ITEMS, ["P5", "M3", "zzz"])
    eq(selected(), ["M3", "P5"], "initial selection (unknown ids dropped)")
    check("2 of 9" in pg.inner_text("[data-ec=count]"), "live count")
    pg.screenshot(path=str(OUT / "chooser-360x640.png"))
    check(pg.locator(".eo-sheet").evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "chooser: no horizontal overflow")
    cols = pg.eval_on_selector_all(".ec-chip", "es => new Set(es.map(e => Math.round(e.getBoundingClientRect().x))).size")
    eq(cols, 2, "two columns")
    check(all(h_ >= 47.5 for h_ in pg.eval_on_selector_all(".ec-chip, .ec-start, .ec-presets .btn", "es => es.map(e => e.getBoundingClientRect().height)")), "chooser touch targets >= 48 px")
    pg.click("[data-preset=none]")
    eq(selected(), [], "preset None")
    pg.click("[data-act=start]")
    check("at least 2" in pg.inner_text(".ec-msg"), "inline message for < 2")
    check(pg.evaluate("() => window.__started") is None and pg.locator(".eo-sheet").count() == 1, "Start with 0 does not start or close")
    check(not pg.locator("[data-act=start]").is_disabled(), "Start button is not disabled")
    pg.click(".ec-chip[data-id=P5]")
    pg.click("[data-act=start]")
    check("at least 2" in pg.inner_text(".ec-msg"), "inline message for 1 chosen")
    pg.click("[data-preset=all]")
    eq(len(selected()), 9, "preset All")
    check(pg.inner_text(".ec-msg").strip() == "", "message clears once >= 2")
    pg.click("[data-preset=thirds]")
    eq(selected(), ["m3", "M3"], "preset Thirds")
    pg.click("[data-preset=fourths-fifths]")
    eq(selected(), ["P4", "P5"], "preset Fourths and fifths")
    pg.click("[data-preset=hard]")
    eq(selected(), ["TT", "m7", "M7"], "preset Hard ones")
    pg.click(".ec-chip[data-id=P8]")
    pg.click(".ec-chip[data-id=m2]")
    pg.click("[data-act=start]")
    pg.wait_for_selector(".eo-sheet", state="detached")
    eq(pg.evaluate("() => window.__started"), ["m2", "TT", "m7", "M7", "P8"], "Start returns ids in item order")
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('intervals')"), ["m2", "TT", "m7", "M7", "P8"], "selection saved")
    open_chooser("intervals", ITEMS, pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('intervals')"))
    eq(selected(), ["m2", "TT", "m7", "M7", "P8"], "selection remembered when reopened")
    pg.click(".eo-sheet .sheet-drag")
    pg.wait_for_selector(".eo-sheet", state="detached")
    open_chooser("chords", CHORDS, [])
    names = pg.eval_on_selector_all(".ec-presets .btn", "es => es.map(e => e.textContent)")
    eq(names, ["All", "None", "Triads", "Sevenths"], "chord presets")
    pg.click("[data-preset=triads]")
    eq(selected(), ["maj", "min", "dim"], "preset Triads")
    pg.click("[data-preset=sevenths]")
    eq(selected(), ["dom7", "maj7"], "preset Sevenths")
    pg.screenshot(path=str(OUT / "chooser-chords-360x640.png"))
    pg.click("[data-act=start]")
    pg.wait_for_selector(".eo-sheet", state="detached")
    eq(pg.evaluate("() => window.__started"), ["dom7", "maj7"], "chords start")
    eq(pg.evaluate("() => window.__ear.progress.settings.loadCustomSelection('chords')"), ["dom7", "maj7"], "chords selection saved separately")

    # ---------- backup round trip (the app's real exportLibrary / importLibrary) ----------
    pg.evaluate(SAVES, {"tempoBpm": 60, "instrument": "guitar"})
    pg.evaluate("""async () => { const s = window.__ear.progress.saveResult;
        await s({key:'intervals:1',date:'2026-04-01T10:00:00Z',correct:6,total:10,mistakes:[{asked:'M3',answered:'m3'}]});
        await s({key:'intervals:1',date:'2026-04-02T10:00:00Z',correct:9,total:10,mistakes:[]}); await s({key:'chords:2',date:'2026-04-03T10:00:00Z',correct:5,total:5,mistakes:[]}); }""")
    data = pg.evaluate("() => window.__ear.progress.backup.export()")
    z = zipfile.ZipFile(io.BytesIO(bytes(data)))
    lib = json.loads(z.read("library.json"))
    check("ear" in lib and lib["ear"]["settings"]["tempoBpm"] == 60 and len(lib["ear"]["progress"]["sessions"]["intervals:1"]) == 2, f"backup has ear field: {list(lib.get('ear', {}))}")
    ctx2 = b.new_context(viewport={"width": 360, "height": 640})
    pgb = new_page(ctx2)
    eq(pgb.evaluate("() => window.__ear.progress.getAllSummaries()"), {}, "fresh profile is empty")
    pgb.evaluate("b => window.__ear.progress.backup.import(b)", data)
    sm = pgb.evaluate(GET, "intervals:1")
    eq((sm["attempts"], sm["best"]["percent"], sm["stars"]), (2, 90, 2), "restore: progress back")
    eq(pgb.evaluate(GET, "chords:2")["stars"], 3, "restore: other key back")
    s = pgb.evaluate(LOAD)
    eq((s["tempoBpm"], s["instrument"]), (60, "guitar"), "restore: settings back (fresh profile)")
    eq(pgb.evaluate("() => window.__ear.progress.settings.getSettings().tempoBpm"), 60, "restore: settings cache refreshed")
    eq(pgb.evaluate("() => window.__ear.progress.settings.loadCustomSelection('chords')"), ["dom7", "maj7"], "restore: custom selection back")
    pgb.evaluate("b => window.__ear.progress.backup.import(b)", data)
    eq(pgb.evaluate(GET, "intervals:1")["attempts"], 2, "restore twice: no duplicate sessions")
    # a newer local session is kept alongside; settings stay local
    pgb.evaluate(SAVES, {"tempoBpm": 100})
    pgb.evaluate(SAVE, res("intervals:1", 10, 10, "2026-05-01T10:00:00Z"))
    pgb.evaluate("b => window.__ear.progress.backup.import(b)", data)
    sm = pgb.evaluate(GET, "intervals:1")
    eq((sm["attempts"], sm["recent"][0]["date"][:10]), (3, "2026-05-01"), "merge keeps local + backup sessions, newest first")
    eq(pgb.evaluate(LOAD)["tempoBpm"], 100, "restore keeps local settings when they exist")
    # merge caps at 20 newest
    pgb.evaluate("""async () => { for (let i = 0; i < 25; i++) await window.__ear.progress.saveResult({key:'chords:9', date:'2026-06-'+String(i+1).padStart(2,'0')+'T00:00:00Z', correct:3, total:5, mistakes:[]}); }""")
    data2 = pgb.evaluate("() => window.__ear.progress.backup.export()")
    pgb.evaluate("() => window.__ear.progress.clearProgress('chords')")
    pgb.evaluate("b => window.__ear.progress.backup.import(b)", data2)
    eq(pgb.evaluate(GET, "chords:9")["attempts"], 20, "merge keeps at most 20 per key")
    ctx2.close()
    # old backup without the ear field
    old = io.BytesIO()
    with zipfile.ZipFile(old, "w") as zo:
        for n in z.namelist():
            d = z.read(n)
            if n == "library.json":
                j = json.loads(d)
                j.pop("ear", None)
                d = json.dumps(j).encode()
            zo.writestr(n, d)
    ctx3 = b.new_context(viewport={"width": 360, "height": 640})
    pgc = new_page(ctx3)
    r = pgc.evaluate("b => window.__ear.progress.backup.import(b)", list(old.getvalue()))
    check(r is not None and r["added"] == 0, f"old backup (no ear field) restores: {r}")
    eq(pgc.evaluate("() => window.__ear.progress.getAllSummaries()"), {}, "old backup: no progress, no error")
    eq(pgc.evaluate(LOAD)["tempoBpm"], 72, "old backup: settings stay default")
    ctx3.close()

    check(not errors, f"no page errors: {errors}")
    b.close()

print("\nFAILED: %d" % len(fails) if fails else "\nALL OK")
sys.exit(1 if fails else 0)
