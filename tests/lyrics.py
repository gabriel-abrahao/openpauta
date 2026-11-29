"""Lyrics-only view: lines and hyphenated words, verses, highlight follows playback, tap to seek,
font size persists, no-lyrics message, My Voice integration, back to the score.

Usage: npm run build && npx vite preview --port 4220 & APP_URL=http://localhost:4220/ python3 tests/lyrics.py [screenshot-dir]
"""
import os
import sys
import time

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4220/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/lyrics-test"
HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures/lyrics")
os.makedirs(OUT, exist_ok=True)
failures = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        failures.append(msg)


def open_score(pg, name_part):
    pg.click(f".score-card:has-text('{name_part}') .score-main")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(300)


def view_lyrics(pg, on=True):
    pg.click("[aria-label='Score settings']")
    pg.click(".seg[data-v='lyrics']" if on else ".seg[data-v='page']")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(400)


def words(pg, n=6):
    return pg.eval_on_selector_all(".lyrics-word", f"e => e.slice(0, {n}).map(x => x.textContent)")


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(800)
    pg.set_input_files("input[type=file]", [
        os.path.join(FIX, "ode-to-joy-sung.musicxml"),
        os.path.join(FIX, "lindenbaum-excerpt.musicxml"),
        os.path.join(HERE, "../public/samples/ode-to-joy.musicxml"),
    ])
    pg.wait_for_function("document.querySelectorAll('.score-card').length >= 3", timeout=20000)

    # 1. lines, hyphenated words, verses
    open_score(pg, "Ode to Joy (sung)")
    view_lyrics(pg)
    check(pg.evaluate("document.querySelector('.score-viewport').hidden") is True, "score hidden, lyrics shown")
    w = words(pg)
    check(w[:4] == ["Freu-de,", "schö-ner", "Göt-ter-fun-ken,", "Toch-ter"], f"words joined with hyphens: {w}")
    nlines = pg.eval_on_selector_all(".lyrics-line", "e => e.length")
    bars = pg.eval_on_selector_all(".lyrics-bar-no", "e => e.map(x => x.textContent)")
    check(nlines >= 2 and bars[0] == "1", f"{nlines} lines with bar numbers {bars}")
    check(pg.is_visible("[role=radiogroup][aria-label='Verse']"), "verse chips shown (2 verses)")
    pg.click("[role=radio][aria-label='Verse 2']")
    pg.wait_for_timeout(200)
    w2 = words(pg, 3)
    check(w2[:2] == ["Dei-ne", "Zau-ber"], f"verse 2: {w2}")
    pg.click("[role=radio][aria-label='All verses']")
    pg.wait_for_timeout(200)
    rows = pg.eval_on_selector(".lyrics-line", "l => [...l.querySelectorAll('.lyrics-verse')].map(r => r.querySelector('.lyrics-word')?.textContent)")
    check(rows[:2] == ["Freu-de,", "Dei-ne"], f"all verses stacked per line: {rows}")
    pg.click("[role=radio][aria-label='Verse 1']")
    pg.screenshot(path=f"{OUT}/1-lyrics-portrait.png")

    # 2. highlight follows playback
    pg.click("[aria-label='Stop']")
    pg.click(".play-btn")
    seen = []
    t = time.time()
    while time.time() - t < 5:
        now = pg.evaluate("window.__lyricsNow")
        if now and (not seen or seen[-1] != now["i"]):
            seen.append(now["i"])
        time.sleep(0.1)
    pg.click(".play-btn")
    check(len(seen) >= 3 and seen == sorted(seen), f"highlight advances during playback: {seen}")
    check(pg.eval_on_selector_all(".lyrics-syl.now", "e => e.length") == 1, "exactly one syllable highlighted")

    # 3. tap to seek
    target = pg.query_selector_all(".lyrics-syl")[12]
    txt = target.text_content()
    target.click()
    pg.wait_for_timeout(300)
    st = pg.evaluate("(() => { const a = window.__scoreApi, n = window.__lyricsNow; return {now: n, tick: a.tickPosition}; })()")
    check(st["now"]["text"] == txt and st["tick"] > 0, f"tap '{txt}' seeks there: {st}")

    # 4. font size persists
    before = pg.evaluate("getComputedStyle(document.querySelector('.lyrics-lines')).fontSize")
    pg.click("[aria-label='Larger text']")
    pg.click("[aria-label='Larger text']")
    after = pg.evaluate("getComputedStyle(document.querySelector('.lyrics-lines')).fontSize")
    pg.reload()
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(500)
    reloaded = pg.evaluate("getComputedStyle(document.querySelector('.lyrics-lines')).fontSize")
    check(before != after and after == reloaded and not pg.evaluate("document.querySelector('.lyrics-view').hidden"), f"font {before} → {after}, after reload {reloaded}, view kept")

    # 5. landscape + docked piano
    pg.click("button.piano-toggle")
    pg.wait_for_selector("div.piano")
    pg.set_viewport_size({"width": 844, "height": 390})
    pg.wait_for_timeout(500)
    r = pg.evaluate("(() => { const l = document.querySelector('.lyrics-lines').getBoundingClientRect(), k = document.querySelector('div.piano').getBoundingClientRect(); return [l.bottom, k.top]; })()")
    check(r[0] <= r[1] + 1, f"lyrics end above the docked piano: {r}")
    pg.screenshot(path=f"{OUT}/2-lyrics-landscape-piano.png")
    pg.set_viewport_size({"width": 390, "height": 844})
    pg.click("button.piano-toggle")
    pg.wait_for_timeout(300)

    # 6. back to the score
    view_lyrics(pg, False)
    pg.wait_for_timeout(800)
    check(not pg.evaluate("document.querySelector('.score-viewport').hidden") and pg.eval_on_selector_all(".at-surface svg", "e => e.length") > 0, "back to page view: score visible and rendered")

    # 7. no lyrics → neutral message
    pg.click("text=‹ Library")
    open_score(pg, "Flute")
    view_lyrics(pg)
    check(pg.text_content(".lyrics-empty") == "No lyrics in this score yet.", f"no-lyrics message: {pg.text_content('.lyrics-lines')!r}")
    view_lyrics(pg, False)

    # 8. Lindenbaum with My Voice → lyrics of my voice, toggled from the My Voice sheet
    pg.click("text=‹ Library")
    open_score(pg, "Lindenbaum")
    pg.click(".mv-btn")
    tracks = pg.eval_on_selector_all("select[aria-label='My voice'] option", "e => e.map(x => x.textContent)")
    pg.select_option("select[aria-label='My voice']", index=1)
    pg.wait_for_timeout(300)
    pg.click("button[aria-label='📝 Lyrics only']")
    pg.wait_for_timeout(500)
    pg.keyboard.press("Escape")
    w = words(pg, 8)
    bars = pg.eval_on_selector_all(".lyrics-bar-no", "e => e.map(x => x.textContent)")
    check(len(w) >= 6 and w[1] == "Bru-nnen", f"(corpus hyphenation) Lindenbaum ({tracks[1]}): {w} bars {bars}")
    pg.screenshot(path=f"{OUT}/3-lindenbaum.png")

    check(not errs, f"no page errors {errs}")
    b.close()

print("\nRESULT:", "PASS" if not failures else f"FAIL ({len(failures)})")
sys.exit(1 if failures else 0)
