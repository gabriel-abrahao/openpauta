"""Multi-page import: combine sheet, page order, title choice, cancel, separate import, share.

Usage:  npm run build && npx vite preview --port 4190 &
        APP_URL=http://localhost:4190/ python3 tests/multi_page.py [light|reorder|drag|cancel|separate|single|share|complex ...]

Fixtures (tests/fixtures/multi/): two-page-a.png (title "Two Page Tune", rising notes from C4),
two-page-b.png (no title, starts on G5), dichterliebe-p1/p2.png (real 2-page scan).
"""
import os
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = os.environ.get("APP_URL", "http://localhost:4190/")
FIX = Path(__file__).parent / "fixtures" / "multi"
A, B = FIX / "two-page-a.png", FIX / "two-page-b.png"
P1, P2 = FIX / "dichterliebe-p1.png", FIX / "dichterliebe-p2.png"
ALL = ["light", "reorder", "drag", "cancel", "separate", "single", "share", "complex"]
wanted = sys.argv[1:] or ALL

SCORES = """() => new Promise(r => { const q = indexedDB.open('sheet-music-player'); q.onsuccess = () => {
  const g = q.result.transaction('scores').objectStore('scores').getAll();
  g.onsuccess = () => r(g.result.map(s => ({ title: s.title, status: s.status, source: s.sourceName,
    xml: new TextDecoder().decode(s.data) }))); }; })"""


def first_note_and_measures(xml: str) -> tuple[str, int]:
    root = ET.fromstring(xml.split("?>", 1)[-1] if xml.startswith("<?xml") else xml)
    part = root.find("part")
    n = part.find(".//note/pitch")
    first = f"{n.findtext('step')}{n.findtext('octave')}" if n is not None else "?"
    return first, len(part.findall("measure"))


def page_labels(pg) -> list[str]:
    return [e.inner_text() for e in pg.query_selector_all(".page-row .page-name")]


def wait_ocr(pg, timeout=900):
    try:
        pg.click("text=Download & start", timeout=5000)
    except Exception:
        pass
    pg.wait_for_selector(".ocr-panel", state="attached", timeout=30000)
    pg.wait_for_selector(".ocr-panel", state="detached", timeout=timeout * 1000)


def main() -> int:
    fails = 0

    def check(name: str, cond: bool, info: str):
        nonlocal fails
        fails += not cond
        print(f"[{name}] {'OK  ' if cond else 'FAIL'} {info}")

    with sync_playwright() as p:
        exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        b = p.chromium.launch(executable_path=exe)
        pg = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True).new_page()
        pg.set_default_timeout(60000)
        errors: list[str] = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(APP)
        pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)

        def scores():
            return pg.evaluate(SCORES)

        def new_scores(before):
            seen = {(s["title"], s["source"]) for s in before}
            return [s for s in scores() if (s["title"], s["source"]) not in seen]

        if "light" in wanted:  # picked in "wrong" order; natural sort puts A first; detected title used
            before = scores()
            pg.set_input_files("input[type=file]", [str(B), str(A)])
            pg.wait_for_selector(".combine-sheet")
            labels = page_labels(pg)
            t = time.time()
            pg.click("text=Combine & read")
            wait_ocr(pg)
            new = new_scores(before)
            first, nm = first_note_and_measures(new[0]["xml"]) if new else ("?", 0)
            check("light", labels == ["two-page-a.png", "two-page-b.png"] and len(new) == 1 and first == "C4" and nm >= 7
                  and new[0]["title"] == "Two Page Tune" and new[0]["status"] == "needs-review" and new[0]["source"].endswith(".pages.zip"),
                  f"order={labels} first={first} measures={nm} title={new[0]['title'] if new else None!r} {time.time() - t:.1f}s")

        if "reorder" in wanted:  # ↓ button: B first; a typed title wins over the detected one
            before = scores()
            pg.set_input_files("input[type=file]", [str(A), str(B)])
            pg.wait_for_selector(".combine-sheet")
            pg.click("[aria-label='Move page 1 down']")
            labels = page_labels(pg)
            pg.fill("[aria-label='Score title']", "Reversed order")
            t = time.time()
            pg.click("text=Combine & read")
            wait_ocr(pg)
            new = new_scores(before)
            first, nm = first_note_and_measures(new[0]["xml"]) if new else ("?", 0)
            check("reorder", labels == ["two-page-b.png", "two-page-a.png"] and len(new) == 1 and first == "G5"
                  and new[0]["title"] == "Reversed order",
                  f"order={labels} first={first} measures={nm} title={new[0]['title'] if new else None!r} {time.time() - t:.1f}s")

        if "drag" in wanted:  # pointer drag on the handle (mouse); then cancel
            pg.set_input_files("input[type=file]", [str(A), str(B)])
            pg.wait_for_selector(".combine-sheet")
            h2 = pg.query_selector_all(".drag-handle")[1].bounding_box()
            r1 = pg.query_selector_all(".page-row")[0].bounding_box()
            pg.mouse.move(h2["x"] + h2["width"] / 2, h2["y"] + h2["height"] / 2)
            pg.mouse.down()
            for k in range(1, 9):
                pg.mouse.move(h2["x"] + h2["width"] / 2, h2["y"] - (h2["y"] - r1["y"] + 10) * k / 8)
            pg.mouse.up()
            labels = page_labels(pg)
            pg.keyboard.press("Escape")
            check("drag", labels == ["two-page-b.png", "two-page-a.png"] and not pg.query_selector(".combine-sheet"),
                  f"order after drag={labels}")

        if "cancel" in wanted:  # cancel the sheet (nothing added), then cancel a running OCR
            before = len(scores())
            pg.set_input_files("input[type=file]", [str(P1), str(P2)])
            pg.wait_for_selector(".combine-sheet")
            pg.click(".scrim:not([hidden])", position={"x": 10, "y": 10})
            no_sheet = not pg.query_selector(".combine-sheet")
            pg.set_input_files("input[type=file]", [str(P1), str(P2)])
            pg.wait_for_selector(".combine-sheet")
            pg.click("text=Combine & read")
            try:
                pg.click("text=Download & start", timeout=5000)
            except Exception:
                pass
            pg.wait_for_selector(".ocr-panel", timeout=30000)
            pg.wait_for_timeout(1500)
            pg.click(".ocr-panel >> text=Cancel")
            pg.wait_for_selector(".ocr-panel", state="detached", timeout=30000)
            pg.wait_for_timeout(500)
            toast = pg.text_content("#toast") or ""
            check("cancel", no_sheet and len(scores()) == before and "cancelled" in toast.lower(), f"toast={toast!r}")

        if "separate" in wanted:  # two images imported as two scores
            before = scores()
            pg.set_input_files("input[type=file]", [str(FIX.parent / "light" / "little-tune.png"), str(B)])
            pg.wait_for_selector(".combine-sheet")
            t = time.time()
            pg.click("text=Import separately")
            deadline = time.time() + 900
            while time.time() < deadline and len(new_scores(before)) < 2:
                if pg.query_selector("text=Download & start"):
                    pg.click("text=Download & start")
                time.sleep(1)
            new = new_scores(before)
            check("separate", len(new) == 2, f"{len(new)} new scores {[s['title'] for s in new]} {time.time() - t:.1f}s")

        if "single" in wanted:  # one image: no combine sheet, straight to OCR
            before = scores()
            pg.set_input_files("input[type=file]", [str(FIX.parent / "complex" / "chula.png")])
            pg.wait_for_selector(".ocr-panel", timeout=30000)
            sheet = bool(pg.query_selector(".combine-sheet"))
            t = time.time()
            wait_ocr(pg)
            new = new_scores(before)
            check("single", not sheet and len(new) == 1, f"no sheet={not sheet} title={new[0]['title'] if new else None!r} {time.time() - t:.1f}s")

        if "share" in wanted:  # two images shared from Android -> combine sheet -> score opens
            pg.goto(APP + "#/")
            pg.evaluate("""() => { const f = document.createElement('form'); f.method = 'POST'; f.action = './share-target';
              f.enctype = 'multipart/form-data'; const i = document.createElement('input'); i.type = 'file'; i.name = 'files';
              i.multiple = true; i.id = 'share-files'; f.append(i); document.body.append(f); }""")
            pg.set_input_files("#share-files", [str(A), str(B)])
            with pg.expect_navigation():
                pg.evaluate("document.querySelector('#share-files').form.submit()")
            pg.wait_for_selector(".combine-sheet", timeout=30000)
            pg.fill("[aria-label='Score title']", "Shared two pages")
            t = time.time()
            pg.click("text=Combine & read")
            wait_ocr(pg)
            pg.wait_for_timeout(800)
            opened = "#/score/" in pg.evaluate("location.hash")
            check("share", opened, f"opened={opened} {time.time() - t:.1f}s")
            pg.goto(APP + "#/")

        if "complex" in wanted:  # real 2-page scan: more measures than page 1 alone, title from page 1
            before = scores()
            pg.set_input_files("input[type=file]", [str(P2), str(P1)])
            pg.wait_for_selector(".combine-sheet")
            labels = page_labels(pg)
            t = time.time()
            pg.click("text=Combine & read")
            wait_ocr(pg)
            new = new_scores(before)
            first, nm = first_note_and_measures(new[0]["xml"]) if new else ("?", 0)
            check("complex", labels == ["dichterliebe-p1.png", "dichterliebe-p2.png"] and len(new) == 1 and nm > 20,
                  f"order={labels} measures={nm} title={new[0]['title'] if new else None!r} {time.time() - t:.1f}s")

        print("page errors:", errors or "none")
        b.close()
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
