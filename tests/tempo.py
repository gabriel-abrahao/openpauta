"""Tempo setting: BPM shown from the written tempo, ±5 steps, typed value, reset, persisted."""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4173/")
fails = []
def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    ok or fails.append(msg)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    pg = b.new_page(viewport={"width": 390, "height": 844})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL)
    pg.get_by_text("Add sample score").click()
    pg.click(".score-card")
    pg.wait_for_selector(".at-surface svg", timeout=20000)
    pg.wait_for_function("window.__scoreApi && window.__scoreApi.score")
    base = pg.evaluate("Math.round(window.__scoreApi.score.tempo)")
    pg.evaluate("document.querySelector('.sheet[aria-label=\"Score settings\"]').hidden = false")
    inp = pg.locator(".tempo-input")
    check(inp.input_value() == str(base), f"shows written tempo {base}: {inp.input_value()}")
    pg.click("[aria-label='Faster']")
    up = (base - base % 5) + 5
    check(inp.input_value() == str(up), f"+ goes to {up}: {inp.input_value()}")
    check(abs(pg.evaluate("window.__scoreApi.playbackSpeed") - up / base) < 1e-6, "playbackSpeed matches BPM")
    inp.fill("60"); inp.press("Enter")
    check(inp.input_value() == "60", f"typed 60: {inp.input_value()}")
    check(abs(pg.evaluate("window.__scoreApi.playbackSpeed") - max(0.25, 60 / base)) < 1e-6, "speed = 60/base")
    hint = pg.evaluate("[...document.querySelectorAll('.hint')].map(e=>e.textContent).find(t=>t.includes('Written tempo'))")
    check("Written tempo" in (hint or "") and "%" in hint, f"hint: {hint}")
    pg.reload()
    pg.wait_for_selector(".score-card, .at-surface svg", timeout=20000)
    if pg.locator(".at-surface svg").count() == 0:
        pg.click(".score-card")
    pg.wait_for_function("window.__scoreApi && window.__scoreApi.score")
    check(abs(pg.evaluate("window.__scoreApi.playbackSpeed") - max(0.25, 60 / base)) < 1e-6, "persisted after reload")
    pg.evaluate("document.querySelector('.sheet[aria-label=\"Score settings\"]').hidden = false")
    pg.evaluate("[...document.querySelectorAll('.sheet[aria-label=\"Score settings\"] .link-btn')].find(b=>!b.hidden && b.closest('.sheet-row')?.textContent.includes('Tempo')).click()")
    check(pg.locator(".tempo-input").input_value() == str(base) and pg.evaluate("window.__scoreApi.playbackSpeed") == 1, "reset to written tempo")
    pg.screenshot(path="/tmp/tempo.png")
    check(not errors, f"no page errors {errors}")
    b.close()
print("FAILURES:", len(fails))
raise SystemExit(1 if fails else 0)
