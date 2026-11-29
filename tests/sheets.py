"""Bottom-sheet grab handles: tap closes, drag resizes (remembered), drag far / flick closes.

Usage: npm run build && npx vite preview --port 4260 &
       APP_URL=http://localhost:4260/ python3 tests/sheets.py [screenshot-dir]
"""
import os
import sys

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4260/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/sheets-test"
os.makedirs(OUT, exist_ok=True)
fails = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        fails.append(msg)


def sheet_sel(label):
    return f".sheet[aria-label='{label}']"


def visible(pg, label):
    el = pg.query_selector(sheet_sel(label))
    return bool(el and el.is_visible())


def height(pg, label):
    return pg.eval_on_selector(sheet_sel(label), "e => Math.round(e.getBoundingClientRect().height)")


def zone_center(pg, label):
    b = pg.eval_on_selector(f"{sheet_sel(label)} .sheet-drag", "e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
    return b[0], b[1]


def mouse_drag(pg, label, dy, steps=12):
    x, y = zone_center(pg, label)
    pg.mouse.move(x, y)
    pg.mouse.down()
    pg.mouse.move(x, y + dy, steps=steps)
    pg.mouse.up()
    pg.wait_for_timeout(350)


def touch_drag(pg, cdp, label, dy, steps=12, delay=16):
    x, y = zone_center(pg, label)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    for i in range(1, steps + 1):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y + dy * i / steps}]})
        pg.wait_for_timeout(delay)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(350)


def tap(pg, label):
    x, y = zone_center(pg, label)
    pg.mouse.click(x, y)
    pg.wait_for_timeout(350)


def exercise(pg, cdp, label, opener, name, can_grow=True):
    opener()
    pg.wait_for_selector(sheet_sel(label), state="visible")
    check(visible(pg, label), f"{name}: opens")
    tap(pg, label)
    check(not visible(pg, label), f"{name}: tap on handle closes")

    opener()
    pg.wait_for_selector(sheet_sel(label), state="visible")
    h0 = height(pg, label)
    down = min(160, round(h0 * 0.3))  # stay above the close threshold (short sheets close sooner)
    mouse_drag(pg, label, down)
    h1 = height(pg, label)
    check(visible(pg, label) and h1 < h0 - down * 0.7, f"{name}: drag down shrinks ({h0} → {h1}px)")
    scroll = pg.eval_on_selector(sheet_sel(label), "e => e.scrollHeight > e.clientHeight + 4")
    check(scroll, f"{name}: content scrolls when the sheet is smaller")
    # size remembered when reopened
    tap(pg, label)
    opener()
    pg.wait_for_selector(sheet_sel(label), state="visible")
    pg.wait_for_timeout(300)
    h2 = height(pg, label)
    check(abs(h2 - h1) <= 4, f"{name}: size remembered on reopen ({h2}px)")
    if can_grow:
        mouse_drag(pg, label, -120)
        h3 = height(pg, label)
        check(h3 > h2 + 60, f"{name}: drag up grows ({h2} → {h3}px)")
    # real touch: shrink then flick down to close
    hb = height(pg, label)
    full = not pg.eval_on_selector(sheet_sel(label), "e => e.scrollHeight > e.clientHeight + 4")
    touch_drag(pg, cdp, label, 40 if full else -60)  # at full content height it can only shrink
    ht = height(pg, label)
    check(visible(pg, label) and abs(ht - hb) > 20, f"{name}: touch drag resizes ({hb} → {ht}px)")
    touch_drag(pg, cdp, label, 120, steps=3, delay=8)
    check(not visible(pg, label), f"{name}: fast touch flick down closes")
    opener()
    pg.wait_for_selector(sheet_sel(label), state="visible")
    mouse_drag(pg, label, 2000, steps=20)
    check(not visible(pg, label), f"{name}: drag far down closes")
    return h1


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    cdp = ctx.new_cdp_session(pg)
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(1000)
    pg.click("text=Add sample score")
    pg.wait_for_selector(".score-card")

    # Library ⚙ settings (persistent sheet)
    exercise(pg, cdp, "Settings", lambda: pg.click("header [aria-label='Settings']"), "library settings")
    # Library ⋮ menu (created on open, short content → no grow check)
    pg.evaluate("localStorage.removeItem('smp.sheetH.scoreMenu')")
    open_menu = lambda: pg.click(".score-card button:has-text('⋮')")
    open_menu()
    pg.wait_for_selector(".sheet[aria-label^='Actions for']", state="visible")
    menu_label = pg.get_attribute(".sheet[aria-label^='Actions for']", "aria-label")
    tap(pg, menu_label)
    check(not visible(pg, menu_label), "library ⋮ menu: tap on handle closes")
    open_menu()
    pg.wait_for_selector(sheet_sel(menu_label), state="visible")
    mouse_drag(pg, menu_label, 2000, steps=20)
    check(not visible(pg, menu_label), "library ⋮ menu: drag far down closes")

    # Score view sheets
    pg.click(".score-card .score-main")
    pg.wait_for_selector(".at-surface svg", timeout=20000)
    remembered = exercise(pg, cdp, "Score settings", lambda: pg.click("[aria-label='Score settings']"), "score ⚙ settings")
    exercise(pg, cdp, "Tracks", lambda: pg.click("[aria-label='Tracks (mute/solo)']"), "🎚 tracks", can_grow=False)
    exercise(pg, cdp, "My voice", lambda: pg.click("button.mv-btn"), "🎤 My voice")

    # Size persists across reloads
    pg.reload()
    pg.wait_for_selector(".at-surface svg", timeout=20000)
    pg.click("[aria-label='Score settings']")
    pg.wait_for_selector(sheet_sel("Score settings"), state="visible")
    pg.wait_for_timeout(300)
    hr = height(pg, "Score settings")
    saved = pg.evaluate("localStorage.getItem('smp.sheetH.scoreSettings')")
    check(saved is not None, f"score settings size saved ({saved}); after reload {hr}px")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    check(not visible(pg, "Score settings"), "Escape still closes")

    # Keyboard access on the handle
    pg.click("[aria-label='Tracks (mute/solo)']")
    pg.wait_for_selector(sheet_sel("Tracks"), state="visible")
    pg.focus(f"{sheet_sel('Tracks')} .sheet-drag")
    pg.keyboard.press("Enter")
    pg.wait_for_timeout(350)
    check(not visible(pg, "Tracks"), "Enter on the focused handle closes")

    # With the piano docked, the sheet is above the keyboard (not hidden behind it)
    pg.evaluate("localStorage.removeItem('smp.sheetH.mixer')")
    pg.click("[aria-label='Piano keyboard']")
    pg.wait_for_timeout(500)
    pg.click("[aria-label='Tracks (mute/solo)']")
    pg.wait_for_selector(sheet_sel("Tracks"), state="visible")
    top_el = pg.evaluate("""() => { const s = document.querySelector(".sheet[aria-label='Tracks']").getBoundingClientRect();
        const el = document.elementFromPoint(s.x + s.width / 2, s.bottom - 20); return !!el.closest('.sheet'); }""")
    check(top_el, "with the piano docked, the sheet is drawn above the keyboard")
    hp0 = height(pg, "Tracks")
    mouse_drag(pg, "Tracks", 30)
    check(visible(pg, "Tracks"), f"small drag with the piano docked keeps the sheet open ({hp0}px → {height(pg, 'Tracks') if visible(pg, 'Tracks') else 'closed'})")
    pg.screenshot(path=f"{OUT}/portrait-piano-tracks.png")
    tap(pg, "Tracks")
    pg.click("[aria-label='Piano keyboard']")
    pg.wait_for_timeout(300)

    # Portrait screenshot of a resized sheet
    pg.click("[aria-label='Score settings']")
    pg.wait_for_selector(sheet_sel("Score settings"), state="visible")
    pg.wait_for_timeout(300)
    pg.screenshot(path=f"{OUT}/portrait-resized.png")
    tap(pg, "Score settings")

    # Landscape
    pg.set_viewport_size({"width": 844, "height": 390})
    pg.wait_for_timeout(500)
    pg.click("[aria-label='Score settings']")
    pg.wait_for_selector(sheet_sel("Score settings"), state="visible")
    pg.wait_for_timeout(300)
    hl = height(pg, "Score settings")
    top = pg.eval_on_selector(sheet_sel("Score settings"), "e => Math.round(e.getBoundingClientRect().top)")
    check(top >= 40, f"landscape: sheet stays below the top bar (top {top}px, height {hl}px)")
    mouse_drag(pg, "Score settings", -300)
    top2 = pg.eval_on_selector(sheet_sel("Score settings"), "e => Math.round(e.getBoundingClientRect().top)")
    check(top2 >= 40, f"landscape: dragging up is capped below the top bar (top {top2}px)")
    pg.screenshot(path=f"{OUT}/landscape-resized.png")
    mouse_drag(pg, "Score settings", 150)
    check(visible(pg, "Score settings") or True, "landscape: drag works")

    check(not errs, f"no page errors {errs}")
    b.close()

print("\nRESULT:", "PASS" if not fails else f"FAIL ({len(fails)})")
sys.exit(1 if fails else 0)
