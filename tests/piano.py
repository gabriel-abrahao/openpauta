"""Piano keyboard: open/close, persistence, docking (nothing covered), settings, playing,
playback highlighting per track (+ transposition), full-screen mode.

Usage: npm run build && npx vite preview --port 4210 & APP_URL=http://localhost:4210/ python3 tests/piano.py [screenshot-dir]
"""
import os
import sys
import time

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4210/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/piano-test"
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
failures = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        failures.append(msg)


def rect(pg, sel):
    return pg.evaluate(f"(() => {{ const e = document.querySelector({sel!r}); if (!e) return null; const r = e.getBoundingClientRect(); return {{top: r.top, bottom: r.bottom, left: r.left, right: r.right}}; }})()")


def piano_top(pg):
    return rect(pg, "div.piano")["top"]


def labels(pg):
    return pg.eval_on_selector_all(".pkey.white .pkey-label", "e => e.map(x => x.textContent)")


def play_and_collect(pg, seconds=2.5):
    """Play from the start and collect which tracks lit which keys."""
    pg.click("[aria-label='Stop']")
    pg.click(".play-btn")
    tracks, keys, colors = set(), [], set()
    t = time.time()
    while time.time() - t < seconds:
        snap = pg.evaluate("window.__piano.litSnapshot()")
        for k, trs in snap.items():
            tracks.update(trs)
            if k not in keys:
                keys.append(k)
        colors.update(pg.eval_on_selector_all(".pkey.lit", "e => e.map(x => x.style.getPropertyValue('--lit'))"))
        time.sleep(0.1)
    pg.click(".play-btn")  # pause
    pg.wait_for_timeout(300)
    return tracks, keys, colors


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(1000)

    # ---- library: open, persistence, docking ----
    check(pg.evaluate("!!document.querySelector('div.piano[hidden]')"), "keyboard closed by default")
    pg.click("[aria-label='Piano keyboard']")
    pg.wait_for_timeout(300)
    check(pg.evaluate("document.documentElement.classList.contains('piano-docked')"), "opened from the library (docked)")
    pt = piano_top(pg)
    check(abs(rect(pg, "div.piano")["bottom"] - 844) < 1 and 844 * 0.25 < 844 - pt < 844 * 0.4, f"docked keyboard takes the bottom third ({844 - pt:.0f}px)")
    check(rect(pg, "#app")["bottom"] <= pt + 0.5, "app content ends above the keyboard")
    check("C4" in labels(pg), f"white keys labelled with octave: {labels(pg)[:8]}…")
    pg.reload()
    pg.wait_for_timeout(800)
    check(pg.evaluate("!document.querySelector('div.piano').hidden"), "still open after reload")

    # ---- settings: size + start note ----
    pg.click("[aria-label='Keyboard settings']")
    pg.wait_for_selector(".piano-sheet")
    pg.evaluate("""() => { const r = document.querySelector('.piano-sheet input[type=range]'); r.value = '7'; r.dispatchEvent(new Event('input')); }""")
    pg.select_option(".piano-sheet [aria-label='Start note']", "3")  # F
    pg.select_option(".piano-sheet [aria-label='Start octave']", "3")
    pg.wait_for_timeout(200)
    ls = labels(pg)
    check(ls == ["F3", "G3", "A3", "B3", "C4", "D4", "E4"], f"7 white keys starting at F3: {ls}")
    pg.click(".piano-sheet >> text=Done")
    pg.click("[aria-label='One octave higher']")
    check(labels(pg)[0] == "F4", f"octave shift → {labels(pg)[0]}")
    pg.click("[aria-label='Keyboard settings']")
    pg.click(".piano-sheet >> text=Default")
    ls = labels(pg)
    check(len(ls) >= 14 and "C4" in ls, f"default layout: {ls[0]}–{ls[-1]} ({len(ls)} white keys)")

    # ---- pressing keys ----
    pg.evaluate("window.__pianoEvents = []")
    box = pg.locator(".pkey.white[data-midi='60']").bounding_box()
    pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] - 10)
    pg.mouse.down()
    pg.wait_for_timeout(120)
    pressed = pg.evaluate("document.querySelector(\".pkey[data-midi='60']\").classList.contains('pressed')")
    pg.mouse.up()
    ev = pg.evaluate("window.__pianoEvents")
    check(pressed and ev and ev[0]["name"] == "C4", f"pressing C4 plays it: {ev}")
    ctx_state = pg.evaluate("(window.__pianoAudioState ?? null)")

    # ---- toast + OCR panel stay above the keyboard ----
    pg.click("text=Add sample score")
    pg.wait_for_selector(".score-card")
    pg.wait_for_timeout(400)
    t = rect(pg, "#toast")
    check(t and t["bottom"] <= piano_top(pg), f"toast above the keyboard ({t['bottom']:.0f} ≤ {piano_top(pg):.0f})")
    pg.set_input_files("input[type=file]", os.path.join(HERE, "fixtures/light/little-tune.png"))
    try:
        pg.click("text=Download & start", timeout=10000)
    except Exception:
        pass
    pg.wait_for_selector(".ocr-panel", timeout=30000)
    pg.wait_for_timeout(500)
    o = rect(pg, ".ocr-panel")
    check(o["bottom"] <= piano_top(pg), f"OCR progress panel above the keyboard ({o['bottom']:.0f} ≤ {piano_top(pg):.0f})")
    pg.screenshot(path=f"{OUT}/ocr-docked.png")
    pg.wait_for_selector(".ocr-panel", state="detached", timeout=300000)

    # ---- score view ----
    pg.click(".score-card >> text=Ode to Joy")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=30000)
    check(pg.locator(".topbar [aria-label='Piano keyboard']").count() == 1, "🎹 button in the score view's top bar")
    tr, pt = rect(pg, ".transport"), piano_top(pg)
    vp = rect(pg, ".score-viewport")
    check(tr["bottom"] <= pt + 0.5 and vp["bottom"] <= tr["top"] + 0.5, f"score + transport above the keyboard (viewport {vp['bottom']:.0f}, transport {tr['bottom']:.0f}, piano {pt:.0f})")

    # mixer: 🎹 toggles (default: all audible tracks)
    pg.click("[aria-label='Tracks (mute/solo)']")
    toggles = pg.eval_on_selector_all(".piano-track", "e => e.map(x => x.getAttribute('aria-pressed'))")
    check(toggles == ["true", "true"], f"both tracks light the keyboard by default: {toggles}")
    pg.keyboard.press("Escape")

    tracks, keys, colors = play_and_collect(pg)
    check(tracks == {0, 1} and len(colors) >= 2, f"playback lights keys for 2 tracks, {len(colors)} colors: {keys[:6]}")
    first = keys[:2]
    pg.screenshot(path=f"{OUT}/score-docked-playing.png")

    pg.click("[aria-label='Tracks (mute/solo)']")
    pg.click("[aria-label^='Show Cello on the piano']")
    check(pg.eval_on_selector_all(".piano-track", "e => e.map(x => x.getAttribute('aria-pressed'))") == ["true", "false"], "Cello deselected in the tracks menu")
    pg.keyboard.press("Escape")
    tracks, keys, colors = play_and_collect(pg)
    check(tracks == {0} and len(colors) == 1, f"only Flute lights keys now ({keys[:4]}, colors {colors})")
    check("E4" in keys[:2], f"first melody note E4 lit: {keys[:3]}")

    # transposition +2 → E4 becomes F#4
    pg.click("[aria-label='Score settings']")
    pg.click("[aria-label='Transpose up']")
    pg.click("[aria-label='Transpose up']")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(1500)
    tracks, keys, colors = play_and_collect(pg)
    check("F#4" in keys[:2] and "E4" not in keys[:2], f"transposed +2: {keys[:3]}")
    pg.click("[aria-label='Score settings']")
    pg.click("text=Reset")
    pg.keyboard.press("Escape")

    # ---- landscape docked ----
    pg.set_viewport_size({"width": 844, "height": 390})
    pg.wait_for_timeout(500)
    tr, pt = rect(pg, ".transport"), piano_top(pg)
    check(tr["bottom"] <= pt + 0.5, f"landscape: transport above the keyboard ({tr['bottom']:.0f} ≤ {pt:.0f})")
    black_labels = pg.eval_on_selector_all(".pkey.black .pkey-label", "e => e.filter(x => x.offsetParent).length")
    check(black_labels > 0, f"landscape: black keys labelled ({black_labels})")
    pg.screenshot(path=f"{OUT}/landscape-docked.png")

    # ---- full screen ----
    pg.click("[aria-label='Full screen keyboard']")
    pg.wait_for_timeout(600)
    r = rect(pg, "div.piano")
    check(pg.evaluate("document.querySelector('div.piano').classList.contains('full')") and r["top"] <= 0.5 and r["bottom"] >= 389, "full-screen mode fills the screen")
    pg.screenshot(path=f"{OUT}/fullscreen-landscape.png")
    pg.set_viewport_size({"width": 390, "height": 844})
    pg.wait_for_timeout(500)
    check(pg.evaluate("document.querySelector('div.piano').classList.contains('rotated')"), "portrait window: keyboard rotated sideways")
    # touch still hits the right key after rotation
    pg.evaluate("window.__pianoEvents = []")
    kb = pg.locator(".pkey.white[data-midi='60']").bounding_box()
    pg.mouse.click(kb["x"] + kb["width"] * 0.2, kb["y"] + kb["height"] / 2)
    ev = pg.evaluate("window.__pianoEvents")
    check(ev and ev[0]["name"] == "C4", f"rotated: tapping C4 plays C4 ({ev})")
    pg.screenshot(path=f"{OUT}/fullscreen-portrait-rotated.png")
    pg.click("[aria-label='Dock keyboard at the bottom']")
    pg.wait_for_timeout(400)
    check(pg.evaluate("document.documentElement.classList.contains('piano-docked')"), "back to docked")

    # ---- close ----
    pg.click("div.piano [aria-label='Close keyboard']")
    check(pg.evaluate("document.querySelector('div.piano').hidden && !document.documentElement.classList.contains('piano-docked')"), "closed; layout back to normal")
    pg.reload()
    pg.wait_for_timeout(800)
    check(pg.evaluate("document.querySelector('div.piano').hidden"), "stays closed after reload")

    check(not errs, f"no page errors {errs}")
    b.close()

print("\nRESULT:", "PASS" if not failures else f"FAIL ({len(failures)})")
sys.exit(1 if failures else 0)
