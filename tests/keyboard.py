"""
Keyboard cursor navigation: Left/Right = previous/next bar, Shift+Left/Right = previous/next note position.

Usage: npm run build && npx vite preview --port 4330 & APP_URL=http://localhost:4330/ python3 -I tests/keyboard.py

Fixture tests/fixtures/anacrusis/pickup44.musicxml (4/4, one-beat pickup padded to a full bar 1, 4 bars, lyrics):
bar starts 0, 3840, 7680, 11520; note onsets 0, 2880, 3840, 5760, 7680, 9600, 11520, 13440.
a) paused: bar stepping, clamping at both ends, "start of the current bar first" on Left
b) paused: note stepping and clamping; time display follows
c) playing: playback continues from the new position
d) ignored: with a sheet open, in the tempo input, with Ctrl held (and preventDefault only when handled)
e) piano docked, lyrics layout
f) the cursor is scrolled into view in a long score
"""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4330/")
FIX = Path(__file__).parent / "fixtures" / "anacrusis"
fails = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    ok or fails.append(msg)


def tick(pg):
    # alphaTab reports the position 1 tick after a seek: snap to the tick that was asked for
    return round(pg.evaluate("window.__scoreApi.tickPosition")) - 1


def seek(pg, t):
    pg.evaluate(f"window.__scoreApi.tickPosition = {t}")
    pg.wait_for_timeout(120)


def press(pg, key):
    pg.keyboard.press(key)
    pg.wait_for_timeout(150)


def open_score(b, path=None, sample=False):
    ctx = b.new_context(viewport={"width": 900, "height": 600})
    pg = ctx.new_page()
    pg.errs = []
    pg.on("pageerror", lambda e: pg.errs.append(str(e)))
    pg.goto(URL)
    if sample:
        pg.get_by_text("Add sample score").click()
    else:
        pg.set_input_files("input[type=file]", str(path))
    pg.wait_for_selector(".score-card", timeout=30000)
    pg.click(".score-card")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.wait_for_function("window.__scoreApi && window.__scoreApi.score && window.__scoreApi.isReadyForPlayback && window.__scoreApi.tickCache", timeout=40000)
    pg.wait_for_timeout(500)
    return ctx, pg


def bar_walk(pg, tag):
    seek(pg, 0)
    got = []
    for _ in range(5):
        press(pg, "ArrowRight")
        got.append(tick(pg))
    check(got == [3840, 7680, 11520, 11520, 11520], f"{tag}: Right steps bars and stays at the last: {got}")
    got = []
    for _ in range(4):
        press(pg, "ArrowLeft")
        got.append(tick(pg))
    check(got == [7680, 3840, 0, 0], f"{tag}: Left steps back and stays at the start: {got}")


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx, pg = open_score(b, FIX / "pickup44.musicxml")
    pg.mouse.click(5, 300)  # focus the page body, not an input

    # a) bars
    bar_walk(pg, "a")
    seek(pg, 8000)
    got = []
    for _ in range(4):
        press(pg, "ArrowLeft")
        got.append(tick(pg))
    check(got == [7680, 3840, 0, 0], f"a: Left inside bar 3 goes to its start first, then bar 2, bar 1: {got}")

    # b) notes
    seek(pg, 0)
    got = []
    for _ in range(9):
        press(pg, "Shift+ArrowRight")
        got.append(tick(pg))
    check(got == [2880, 3840, 5760, 7680, 9600, 11520, 13440, 13440, 13440], f"b: Shift+Right steps note onsets and stays at the last: {got}")
    got = []
    for _ in range(9):
        press(pg, "Shift+ArrowLeft")
        got.append(tick(pg))
    check(got == [11520, 9600, 7680, 5760, 3840, 2880, 0, 0, 0], f"b: Shift+Left steps back to the start and stays: {got}")
    seek(pg, 0)
    for _ in range(3):
        press(pg, "ArrowRight")
    check(not pg.evaluate("document.querySelector('.time').textContent").startswith("0:00 /"), "b: time display follows the cursor: " + pg.evaluate("document.querySelector('.time').textContent"))
    check(pg.evaluate("window.__scoreApi.playerState") == 0, "b: still paused after stepping")

    # c) playing
    seek(pg, 0)
    pg.click(".play-btn")
    pg.wait_for_timeout(400)
    press(pg, "ArrowRight")
    pg.wait_for_timeout(300)
    t = tick(pg)
    check(3840 <= t < 3840 + 960 * 2, f"c: playing, Right jumped to bar 2 and playback continues: {t}")
    check(pg.evaluate("window.__scoreApi.playerState") == 1, "c: still playing")
    pg.wait_for_timeout(500)
    check(tick(pg) > t, "c: tick keeps advancing")
    press(pg, "Shift+ArrowRight")
    pg.wait_for_timeout(200)
    check(pg.evaluate("window.__scoreApi.playerState") == 1 and tick(pg) >= 5760, f"c: Shift+Right while playing: {tick(pg)}")
    pg.click(".play-btn")
    pg.wait_for_timeout(200)

    # d) ignored contexts
    seek(pg, 0)
    ev = pg.evaluate("""() => { const r = {}; for (const [k, init] of [['plain', {}], ['ctrl', {ctrlKey: true}], ['alt', {altKey: true}], ['meta', {metaKey: true}], ['up', {}]]) {
        const e = new KeyboardEvent('keydown', { key: k === 'up' ? 'ArrowUp' : 'ArrowRight', bubbles: true, cancelable: true, ...init }); document.body.dispatchEvent(e); r[k] = e.defaultPrevented; } return r; }""")
    check(ev["plain"] and not ev["ctrl"] and not ev["alt"] and not ev["meta"] and not ev["up"], f"d: preventDefault only when handled: {ev}")
    seek(pg, 0)
    pg.click("[aria-label='Score settings']")
    pg.wait_for_timeout(300)
    press(pg, "ArrowRight")
    check(tick(pg) == 0, "d: ignored with the settings sheet open")
    pg.locator(".tempo-input").focus()
    press(pg, "ArrowRight")
    check(tick(pg) == 0, "d: ignored in the tempo input")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    pg.mouse.click(5, 300)
    press(pg, "ArrowRight")
    check(tick(pg) == 3840, f"d: works again after closing the sheet: {tick(pg)}")
    press(pg, "Control+ArrowRight")
    check(tick(pg) == 3840, "d: Ctrl+Right ignored")
    pg.locator(".seek").focus()
    seek(pg, 0)
    press(pg, "ArrowRight")
    check(tick(pg) < 100, f"d: not a bar step when the seek slider has focus (the slider handles the arrow itself): {tick(pg)}")
    pg.mouse.click(5, 300)

    # e) piano docked, lyrics layout
    btn = pg.locator(".topbar button:has-text('🎹'), .topbar [aria-label*='iano']").first
    btn.click()
    pg.wait_for_timeout(500)
    check(pg.locator(".piano").is_visible(), "e: piano is open")
    pg.mouse.click(5, 300)
    bar_walk(pg, "e piano docked")
    btn.click()
    pg.click("[aria-label='Score settings']")
    pg.click("button:has-text('Lyrics')")
    pg.wait_for_timeout(500)
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    seek(pg, 0)
    pg.mouse.click(5, 300)
    press(pg, "ArrowRight")
    check(tick(pg) == 3840, f"e: lyrics layout: Right moves to bar 2: {tick(pg)}")
    now = pg.evaluate("window.__lyricsNow")
    check(now is not None and now.get("bar") == 2, f"e: lyrics highlight follows (bar {now and now.get('bar')})")
    check(not pg.errs, f"no page errors {pg.errs}")
    ctx.close()

    # f) scrolling in a long score
    ctx, pg = open_score(b, sample=True)
    pg.mouse.click(5, 300)
    n = pg.evaluate("window.__scoreApi.tickCache.masterBars.length")
    for _ in range(n - 1):
        press(pg, "ArrowRight")
    r = pg.evaluate("""() => { const c = document.querySelector('.at-cursor-beat').getBoundingClientRect(), v = document.querySelector('.score-viewport').getBoundingClientRect(); return [c.top >= v.top - 2 && c.bottom <= v.bottom + 2, document.querySelector('.score-viewport').scrollTop]; }""")
    check(r[0], f"f: after {n - 1} bars the cursor is inside the viewport (scrollTop {r[1]:.0f}, {n} bars)")
    check(not pg.errs, f"f: no page errors {pg.errs}")
    ctx.close()
    b.close()
print("FAILURES:", len(fails))
raise SystemExit(1 if fails else 0)
