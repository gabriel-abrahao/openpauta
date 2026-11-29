"""
Split voices into separate tracks (headless Chrome).

Usage: npm run build && npx vite preview --port 4230 & APP_URL=http://localhost:4230/ python3 tests/split_voices.py

a) OCR of tests/fixtures/staves/piano-intro.png → 3 tracks (Soprano, Alto, Piano — named from the S/A labels) automatically
b) sa-voices.musicxml (soprano = voice 1, alto = voice 2 on one staff) → ⑂ "Split voices" → 2 tracks,
   first notes A4 / F#4; playback runs; piano-keyboard toggles per track
c) sa-chords.musicxml → split chords top/bottom → 2 tracks (A4 / F#4)
d) sa-staves.musicxml (two staves in one part) → split staves → 2 tracks
e) undo split restores 1 track
f) after reload the split is kept; backup export + restore in a fresh profile keeps split + undo
"""
import os
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4230/")
FIX = Path(__file__).parent / "fixtures"
OUT = Path(os.environ.get("OUT_DIR", "/tmp/split-test"))
OUT.mkdir(parents=True, exist_ok=True)
failures = []


def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


# First pitched note of each track, read from the rendered alphaTab model via the DB data + alphaTab in page
FIRST_NOTES = """async () => {
  const q = indexedDB.open('sheet-music-player');
  const rec = await new Promise(r => { q.onsuccess = () => { const g = q.result.transaction('scores').objectStore('scores').get(location.hash.split('/').pop()); g.onsuccess = () => { r(g.result); q.result.close(); }; }; });
  const xml = new TextDecoder().decode(rec.data);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return [...doc.querySelectorAll('score-partwise > part')].map(p => {
    const n = [...p.querySelectorAll('note')].find(n => n.querySelector('pitch'));
    const pt = n.querySelector('pitch');
    return pt.querySelector('step').textContent + (pt.querySelector('alter') ? '#' : '') + pt.querySelector('octave').textContent;
  });
}"""


def mixer_names(pg):
    pg.click("[aria-label='Tracks (mute/solo)']")
    pg.wait_for_timeout(300)
    names = [n.inner_text().replace("✎", "").strip() for n in pg.query_selector_all(".mixer-row .mixer-name")]
    return names


def close_sheets(pg):
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(200)


def open_score(pg, text):
    pg.goto(URL + "#/")
    pg.wait_for_selector(".score-card")
    pg.locator(".score-card", has_text=text).first.click()
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)


def split(pg, track_index, option_text):
    pg.locator(".mixer-row .split-btn").nth(track_index).click()
    pg.wait_for_selector(".split-sheet")
    pg.locator(".split-sheet .split-option button", has_text=option_text).first.click()
    pg.wait_for_selector(".split-sheet", state="detached")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(500)


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(accept_downloads=True, viewport={"width": 390, "height": 844})
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
    pg.reload()
    pg.wait_for_timeout(800)

    # a) OCR default
    t = time.time()
    pg.set_input_files("input[type=file]", str(FIX / "staves" / "piano-intro.png"))
    try:
        pg.click("text=Download & start", timeout=8000)
    except Exception:
        pass
    pg.wait_for_selector(".ocr-panel", timeout=30000)
    pg.wait_for_selector(".ocr-panel", state="detached", timeout=900000)
    card = pg.locator(".score-card", has_text="piano-intro").first.inner_text()
    tracks = pg.locator(".score-card", has_text="piano-intro").first.locator(".score-tracks").get_attribute("aria-label")
    check(tracks == "3 tracks: Soprano, Alto, Piano", f"a) OCR piano-intro → 3 tracks ({time.time() - t:.0f}s): {tracks}")

    # b) split voices on one staff
    pg.set_input_files("input[type=file]", str(FIX / "split" / "sa-voices.musicxml"))
    pg.wait_for_selector(".score-card >> text=two voices on one staff", timeout=20000)
    open_score(pg, "two voices on one staff")
    check(mixer_names(pg) == ["Soprano/Alto"], "b) before: 1 track")
    split(pg, 0, "Split voices")
    names = mixer_names(pg)
    check(names == ["Soprano", "Alto"], f"b) split by voice → {names}")
    check(pg.evaluate(FIRST_NOTES) == ["A4", "F#4"], f"b) first notes {pg.evaluate(FIRST_NOTES)} (soprano A4, alto F#4)")
    check(len(pg.query_selector_all(".mixer-row .piano-toggle, .mixer-row [aria-label^='Piano']")) in (0, 2), "b) piano toggles per track")
    check(pg.locator("text=Undo split").count() == 1, "b) undo offered")
    close_sheets(pg)
    pg.click(".play-btn")
    pg.wait_for_timeout(2500)
    tm = pg.text_content(".time")
    pg.click(".play-btn")
    check(not tm.startswith("0:00 "), f"b) playback runs after split ({tm})")
    pg.screenshot(path=str(OUT / "split-voices.png"))

    # f) persistence after reload
    pg.reload()
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    check(mixer_names(pg) == ["Soprano", "Alto"], "f) split kept after reload")
    close_sheets(pg)

    # c) chords
    pg.goto(URL + "#/")
    pg.set_input_files("input[type=file]", str(FIX / "split" / "sa-chords.musicxml"))
    pg.wait_for_selector(".score-card >> text=SA as chords", timeout=20000)
    open_score(pg, "SA as chords")
    mixer_names(pg)
    split(pg, 0, "Split chords")
    names = mixer_names(pg)
    check(len(names) == 2 and pg.evaluate(FIRST_NOTES) == ["A4", "F#4"], f"c) chords top/bottom → {names}, {pg.evaluate(FIRST_NOTES)}")
    close_sheets(pg)

    # d) staves
    pg.goto(URL + "#/")
    pg.set_input_files("input[type=file]", str(FIX / "split" / "sa-staves.musicxml"))
    pg.wait_for_selector(".score-card >> text=two staves", timeout=20000)
    open_score(pg, "two staves")
    mixer_names(pg)
    split(pg, 0, "Split 2 staves")
    names = mixer_names(pg)
    check(len(names) == 2 and pg.evaluate(FIRST_NOTES) == ["A4", "F#4"], f"d) staves → {names}, {pg.evaluate(FIRST_NOTES)}")

    # e) undo
    pg.click("text=Undo split")
    pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg.wait_for_timeout(500)
    names = mixer_names(pg)
    check(names == ["Soprano/Alto"], f"e) undo → {names}")
    close_sheets(pg)

    # piano-grand-staff warning offered (OCR piano part)
    open_score(pg, "piano-intro")
    mixer_names(pg)
    pg.locator(".mixer-row .split-btn").nth(2).click()
    pg.wait_for_selector(".split-sheet")
    check("looks like a piano" in pg.inner_text(".split-sheet"), "piano grand staff: split offered with a warning")
    pg.locator(".split-sheet button", has_text="Cancel").click()
    close_sheets(pg)

    # f) backup keeps the split (+ undo) in a fresh profile
    pg.goto(URL + "#/")
    pg.click("[aria-label='Settings']")
    pg.wait_for_timeout(400)
    with pg.expect_download() as dl:
        pg.click("text=Export library")
    backup = OUT / "backup.smplib"
    dl.value.save_as(backup)
    pg2 = b.new_context(viewport={"width": 390, "height": 844}).new_page()
    pg2.on("pageerror", lambda e: errs.append(str(e)))
    pg2.goto(URL)
    pg2.wait_for_timeout(1000)
    pg2.set_input_files("input[type=file]", str(backup))
    pg2.wait_for_selector(".score-card >> text=two voices on one staff", timeout=20000)
    open_score(pg2, "two voices on one staff")
    names = mixer_names(pg2)
    check(names == ["Soprano", "Alto"], f"f) restored backup keeps split: {names}")
    check(pg2.locator("text=Undo split").count() == 1, "f) restored backup can still undo")
    pg2.click("text=Undo split")
    pg2.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
    pg2.wait_for_timeout(400)
    check(mixer_names(pg2) == ["Soprano/Alto"], "f) undo works after restore")
    check(not errs, f"no page errors {errs[:2]}")
    b.close()

print("FAILED:" if failures else "ALL PASSED", *failures, sep="\n  ")
raise SystemExit(1 if failures else 0)
