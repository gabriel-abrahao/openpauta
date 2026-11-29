"""On-device OCR reads lyrics: imports a lyrics fixture with the in-browser OCR (Pyodide) and checks that the
imported score has lyrics on the right notes, then (optionally) the same page with "Read lyrics" switched
off in settings, to measure the overhead.

Usage:  npm run build && python3 scripts/prepare-omr-assets.py && npx vite preview --port 4240 &
        APP_URL=http://localhost:4240/ python3 tests/ocr_lyrics.py [on] [off] [toggle]

  on      OCR tests/fixtures/lyrics/jeanie.png (2 verses) and check the lyrics (default)
  off     same with lyrics switched off: no <lyric>, and prints the time difference
  toggle  the settings switch is on by default and persists
"""
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = os.environ.get("APP_URL", "http://localhost:4240/")
FIX = Path(__file__).parent / "fixtures" / "lyrics"
PAGE = FIX / "jeanie.png"
wanted = sys.argv[1:] or ["toggle", "on"]

SCORES = """() => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
  const g = q.result.transaction('scores').objectStore('scores').getAll();
  g.onsuccess = () => r(g.result.map(s => ({ id: s.id, title: s.title, status: s.status, source: s.sourceName,
    xml: new TextDecoder().decode(s.data) }))); }; })"""


def lyrics_of(xml: str) -> dict[str, list[str]]:
    root = ET.fromstring(xml.split("?>", 1)[-1] if xml.lstrip().startswith("<?xml") else xml)
    out: dict[str, list[str]] = {}
    for ly in root.iter("lyric"):
        out.setdefault(ly.get("number", "1"), []).append(ly.findtext("text") or "")
    return out


def main() -> int:
    fails = 0

    def check(name: str, cond: bool, info: str):
        nonlocal fails
        fails += not cond
        print(f"[{name}] {'OK  ' if cond else 'FAIL'} {info}", flush=True)

    with sync_playwright() as p:
        exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        b = p.chromium.launch(executable_path=exe)
        pg = b.new_context(viewport={"width": 390, "height": 844}).new_page()
        pg.set_default_timeout(60000)
        errors: list[str] = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(APP)
        pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)

        def ocr(lyrics_on: bool) -> tuple[dict, float]:
            pg.evaluate(
                """on => { const s = JSON.parse(localStorage.getItem('smp.settings') || '{}');
                s.ocrLyrics = on; localStorage.setItem('smp.settings', JSON.stringify(s)); }""",
                lyrics_on,
            )
            before = {s["id"] for s in pg.evaluate(SCORES)}
            t0 = time.time()
            pg.set_input_files("input[type=file]", [str(PAGE)])
            try:
                pg.click("text=Download & start", timeout=5000)
            except Exception:
                pass
            pg.wait_for_selector(".ocr-panel", state="attached", timeout=30000)
            pg.wait_for_selector(".ocr-panel", state="detached", timeout=900_000)
            dt = time.time() - t0
            new = [s for s in pg.evaluate(SCORES) if s["id"] not in before]
            return (new[0] if new else {}), dt

        if "toggle" in wanted:
            pg.click("button[aria-label='Settings']")  # library header (⚙)
            sw = pg.wait_for_selector("input[aria-label='Read lyrics']")
            pg.wait_for_timeout(600)  # sheet slides in
            check("toggle", sw.is_checked(), "'Read lyrics' is on by default")
            sw.dispatch_event("click")
            stored = pg.evaluate("JSON.parse(localStorage.getItem('smp.settings') || '{}').ocrLyrics")
            check("toggle", stored is False, f"switching it off is saved ({stored})")
            sw.dispatch_event("click")
            stored = pg.evaluate("JSON.parse(localStorage.getItem('smp.settings') || '{}').ocrLyrics")
            check("toggle", stored is True, "and on again")
            pg.reload()  # closes the settings sheet
            pg.wait_for_selector("button[aria-label='Settings']")

        t_on = t_off = None
        if "on" in wanted:
            s, t_on = ocr(True)
            check("on", bool(s), f"score imported in {t_on:.0f} s")
            if s:
                ly = lyrics_of(s["xml"])
                v1, v2 = ly.get("1", []), ly.get("2", [])
                words = " ".join(v1 + v2).lower()
                print("   verse 1:", " ".join(v1))
                print("   verse 2:", " ".join(v2))
                check("on", s["status"] == "needs-review", f"status {s['status']}")
                check("on", len(v1) >= 22 and len(v2) >= 22, f"two verses: {len(v1)} + {len(v2)} syllables (GT 29 + 28)")
                expected = ["dream", "jea", "light", "brown", "hair", "air", "smile"]
                missing = [w for w in expected if not re.search(rf"\b{w}", words)]
                check("on", not missing, f"expected words found (missing: {missing})")
                # lyrics sit inside notes (alphaTab shows them under the notes)
                pg.click(f".score-card:has-text('{s['title']}') .score-main")
                pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
                pg.click("[aria-label='Score settings']")
                pg.click(".seg[data-v='lyrics']")
                pg.keyboard.press("Escape")
                pg.wait_for_timeout(500)
                n_words = pg.eval_on_selector_all(".lyrics-word", "e => e.length")
                check("on", n_words >= 20, f"lyrics view shows {n_words} words")
                pg.screenshot(path="/tmp/ocr-lyrics-view.png")
                # remove it again (the same file would be refused as a duplicate by the "off" run)
                pg.evaluate("""id => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
                  const t = q.result.transaction('scores', 'readwrite'); t.objectStore('scores').delete(id);
                  t.oncomplete = () => r(); }; })""", s["id"])
                pg.goto(APP)
                pg.wait_for_selector("button[aria-label='Settings']")

        if "off" in wanted:
            s, t_off = ocr(False)
            check("off", bool(s) and not lyrics_of(s.get("xml", "<a/>")), f"lyrics off: no <lyric> ({t_off:.0f} s)")
            pg.evaluate("""() => { const s = JSON.parse(localStorage.getItem('smp.settings') || '{}');
                delete s.ocrLyrics; localStorage.setItem('smp.settings', JSON.stringify(s)); }""")
        if t_on and t_off:
            print(f"   lyrics overhead on-device: {t_on - t_off:+.0f} s ({t_on:.0f} s vs {t_off:.0f} s; the first run includes engine start-up)")

        check("errors", not errors, f"page errors: {errors[:3]}")
        b.close()
    print("FAILURES:", fails)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
