"""Partial systems on-device: OCR (Pyodide) of tests/fixtures/partial/shanty.png, where systems 1-3 show
only the "Tenor 2" staff (four stacked verses) and systems 4-5 the four parts T1, T2, B1, B2.

Checks: the parts are named from the staff labels (Tenor 1, Tenor 2, Bass 1, Bass 2), the solo notes of
measures 1-8 are in Tenor 2 only, Tenor 2 has verses 1-4 there (no other part has lyrics there), the
score view draws the verse lines, and the Lyrics view shows verse chips 1-4 + All with the verses
stacked per line, and a single verse when a chip is picked.

Usage:  npm run build && python3 scripts/prepare-omr-assets.py && npx vite preview --port 4310 &
        APP_URL=http://localhost:4310/ python3 tests/ocr_partial.py
"""
import os
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = os.environ.get("APP_URL", "http://localhost:4310/")
PAGE = Path(__file__).parent / "fixtures" / "partial" / "shanty.png"
OUT = Path(os.environ.get("OUT_DIR", "/tmp/ocr-partial"))
OUT.mkdir(parents=True, exist_ok=True)
SOLO_BARS = 8

SCORES = """() => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
  const g = q.result.transaction('scores').objectStore('scores').getAll();
  g.onsuccess = () => r(g.result.map(s => ({ id: s.id, title: s.title, xml: new TextDecoder().decode(s.data) }))); }; })"""


def parts_of(xml: str):
    root = ET.fromstring(xml.split("?>", 1)[-1] if xml.lstrip().startswith("<?xml") else xml)
    names = {sp.get("id"): sp.findtext("part-name") for sp in root.find("part-list").findall("score-part")}
    out = []
    for p in root.findall("part"):
        notes, verses = [], []
        for m in p.findall("measure"):
            ns = [n for n in m.findall("note") if n.find("rest") is None]
            notes.append(len(ns))
            verses.append([(ly.get("number", "1"), ly.findtext("text")) for n in ns for ly in n.findall("lyric")])
        out.append({"name": names.get(p.get("id")), "notes": notes, "verses": verses})
    return out


def main() -> int:
    fails = 0

    def check(cond: bool, info: str):
        nonlocal fails
        fails += not cond
        print(f"{'OK  ' if cond else 'FAIL'} {info}", flush=True)

    with sync_playwright() as p:
        exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        b = p.chromium.launch(executable_path=exe)
        pg = b.new_context(viewport={"width": 390, "height": 844}).new_page()
        pg.set_default_timeout(60000)
        errors: list[str] = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(APP)
        pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)

        t0 = time.time()
        pg.set_input_files("input[type=file]", [str(PAGE)])
        try:
            pg.click("text=Download & start", timeout=5000)
        except Exception:
            pass
        pg.wait_for_selector(".ocr-panel", state="attached", timeout=30000)
        pg.wait_for_selector(".ocr-panel", state="detached", timeout=900_000)
        scores = pg.evaluate(SCORES)
        check(bool(scores), f"score imported in {time.time() - t0:.0f} s")
        if not scores:
            return 1
        s = scores[-1]
        (OUT / "shanty.ocr.musicxml").write_text(s["xml"])
        parts = parts_of(s["xml"])
        for k, pt in enumerate(parts, start=1):
            vs = sorted({v for m in pt["verses"] for v, _ in m})
            print(f"   P{k} {pt['name']!r} verses {vs} notes {pt['notes']}")
        names = [pt["name"] for pt in parts]
        check(names == ["Tenor 1", "Tenor 2", "Bass 1", "Bass 2"], f"part names from the labels: {names}")
        solo = [pt["name"] for pt in parts if any(pt["notes"][:SOLO_BARS])]
        check(solo == ["Tenor 2"], f"solo notes (measures 1-{SOLO_BARS}) only in Tenor 2: {solo}")
        t2 = next((pt for pt in parts if pt["name"] == "Tenor 2"), None)
        if t2:
            by_verse: dict[str, list[str]] = {}
            for m in t2["verses"][:SOLO_BARS]:
                for v, text in m:
                    by_verse.setdefault(v, []).append(text or "")
            counts = {v: len(x) for v, x in sorted(by_verse.items())}
            check(sorted(by_verse) == ["1", "2", "3", "4"], f"Tenor 2 has verses 1-4 in the solo: {counts}")
            check(all(n >= 20 for n in counts.values()), "each verse has >= 20 of its 26 syllables")
            check(" ".join(by_verse.get("2", [])[:2]).lower() == "put him", f"verse 2 starts 'Put him': {by_verse.get('2', [])[:4]}")
        others = [pt["name"] for pt in parts if pt["name"] != "Tenor 2" and any(pt["verses"][:SOLO_BARS])]
        check(not others, f"no lyrics on other parts in the solo ({others})")
        chorus = [pt["name"] for pt in parts if sum(len(m) for m in pt["verses"][SOLO_BARS:]) >= 12]
        check(chorus == ["Tenor 1", "Bass 1"], f"chorus lyrics on Tenor 1 and Bass 1: {chorus}")

        # score view: the four verse lines are drawn
        pg.click(f".score-card:has-text('{s['title']}') .score-main")
        pg.wait_for_selector(".play-btn:not([disabled])", timeout=60000)
        pg.wait_for_timeout(1500)
        texts = pg.eval_on_selector_all(".at-surface text", "e => e.map(x => x.textContent)")
        found = [w for w in ("What", "Put", "Shave", "Give") if w in texts]
        check(len(found) == 4, f"score view shows the first word of each verse: {found}")
        pg.screenshot(path=str(OUT / "score.png"))

        # lyrics view, Tenor 2
        pg.click("[aria-label='Score settings']")
        pg.click(".seg[data-v='lyrics']")
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(500)
        if pg.is_visible("select[aria-label='Lyrics of track']"):
            pg.select_option("select[aria-label='Lyrics of track']", label="Tenor 2")
            pg.wait_for_timeout(300)
        chips = pg.eval_on_selector_all("[role=radiogroup][aria-label='Verse'] [role=radio]", "e => e.map(x => x.textContent)")
        check(chips == ["1", "2", "3", "4", "All"], f"verse chips: {chips}")
        checked = pg.eval_on_selector_all("[role=radio][aria-checked=true]", "e => e.map(x => x.textContent)")
        check(checked == ["All"], f"all verses shown by default with 4 verses ({checked})")
        first = pg.eval_on_selector(".lyrics-line", "l => [...l.querySelectorAll('.lyrics-verse')].map(r => r.querySelector('.lyrics-word')?.textContent)")
        check(first == ["What", "Put", "Shave", "Give"], f"first line stacks the 4 verses: {first}")
        pg.screenshot(path=str(OUT / "lyrics-all.png"))
        pg.click("[role=radio][aria-label='Verse 3']")
        pg.wait_for_timeout(200)
        w = pg.eval_on_selector_all(".lyrics-word", "e => e.slice(0, 3).map(x => x.textContent)")
        rows = pg.eval_on_selector_all(".lyrics-verse", "e => e.length")
        check(w[:1] == ["Shave"] and rows == 0, f"verse 3 alone: {w}")
        pg.screenshot(path=str(OUT / "lyrics-verse3.png"))
        pg.click("[role=radio][aria-label='All verses']")

        check(not errors, f"page errors: {errors[:3]}")
        b.close()
    print("FAILURES:", fails)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
