"""
Hidden-staves OCR test + library export menu (headless Chrome, on-device OCR).

Usage: APP_URL=http://localhost:4201/ python3 tests/staves.py

1. piano-intro.png: system 1 shows only the piano (voices hidden). Expect 3 parts named from the staff
   labels (Soprano, Alto — "S"/"A" on the page — and Piano), 12 measures each,
   measures 1-4: piano has notes, voices only rests.
2. two-pages.pdf: 2 pages, each starting with a piano-only system -> 24 measures, voices rest in
   1-4 and 13-16.
3. Library menu: Export MusicXML of an OCR'd score and of a compressed .mxl score (download
   event, content checked), Export original file of the OCR'd score.
"""
import os
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4201/")
FIX = Path(__file__).parent / "fixtures"
OUT = Path(os.environ.get("OUT_DIR", "/tmp/staves-test"))
OUT.mkdir(parents=True, exist_ok=True)
failures = []


def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


def parts_summary(xml_text):
    root = ET.fromstring(xml_text.encode())
    names = {sp.get("id"): sp.findtext("part-name") for sp in root.find("part-list").findall("score-part")}
    out = []
    for p in root.findall("part"):
        notes = [len([n for n in m.findall("note") if n.find("rest") is None]) for m in p.findall("measure")]
        out.append((names.get(p.get("id")), notes))
    return out


def open_menu_and_export(pg, card_text, item):
    card = pg.locator(".score-card", has_text=card_text).first
    card.locator(".menu-btn").click()
    with pg.expect_download() as dl:
        pg.get_by_role("button", name=item).first.click()
    path = OUT / dl.value.suggested_filename
    dl.value.save_as(path)
    return path


def ocr(pg, path):
    t = time.time()
    pg.set_input_files("input[type=file]", str(path))
    try:
        pg.click("text=Download & start", timeout=8000)
    except Exception:
        pass
    pg.wait_for_selector(".ocr-panel", timeout=30000)
    pg.wait_for_selector(".ocr-panel", state="detached", timeout=900000)
    return time.time() - t


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    pg = b.new_context(accept_downloads=True, viewport={"width": 390, "height": 844}).new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=20000)
    pg.reload()
    pg.wait_for_timeout(800)

    # 1. single page, piano-only first system
    secs = ocr(pg, FIX / "staves" / "piano-intro.png")
    xml = open_menu_and_export(pg, "piano-intro", "Export MusicXML").read_text()
    s = parts_summary(xml)
    print(f"     piano-intro: {secs:.0f}s parts={[(n, len(m)) for n, m in s]}")
    check(len(s) == 3, "piano-intro: 3 parts")
    names = [n for n, _ in s]
    check(names == ["Soprano", "Alto", "Piano"], f"piano-intro: parts Soprano, Alto, Piano from the labels ({names})")
    piano = next((m for n, m in s if n == "Piano"), [])
    v1 = next((m for n, m in s if n == "Soprano"), [])
    v2 = next((m for n, m in s if n == "Alto"), [])
    check(len(piano) == 12 and len(v1) == 12 and len(v2) == 12, "piano-intro: 12 measures per part")
    check(all(c > 0 for c in piano[:4]), "piano-intro: system-1 piano notes are in the Piano part")
    check(all(c == 0 for c in v1[:4] + v2[:4]), "piano-intro: both voices rest during the piano intro")
    check(all(c > 0 for c in v1[4:] + v2[4:]), "piano-intro: both voices sing from measure 5")
    pg.keyboard.press("Escape")

    # 2. two pages (PDF)
    secs = ocr(pg, FIX / "staves" / "two-pages.pdf")
    xml = open_menu_and_export(pg, "two-pages", "Export MusicXML").read_text()
    s = parts_summary(xml)
    print(f"     two-pages: {secs:.0f}s parts={[(n, len(m)) for n, m in s]}")
    v1 = next((m for n, m in s if n == "Soprano"), [])
    v2 = next((m for n, m in s if n == "Alto"), [])
    piano = next((m for n, m in s if n == "Piano"), [])
    check(len(s) == 3 and len(v1) == 24 and len(v2) == 24 and len(piano) == 24, "two-pages: 3 parts x 24 measures")
    check(all(c == 0 for c in v1[0:4] + v1[12:16] + v2[0:4] + v2[12:16]), "two-pages: voices rest in both piano-only systems")
    check(all(c > 0 for c in piano), "two-pages: Piano plays throughout")

    # 3. export menu on other score types
    orig = open_menu_and_export(pg, "two-pages", "Export original file")
    check(orig.suffix == ".pdf" and orig.read_bytes()[:4] == b"%PDF", f"export original of OCR'd PDF ({orig.name})")
    mxl = Path("/home/claude/ode-to-joy.mxl")
    if mxl.exists():
        pg.set_input_files("input[type=file]", str(mxl))
        pg.wait_for_selector(".score-card >> text=Ode to Joy", timeout=20000)
        xml = open_menu_and_export(pg, "ode-to-joy.mxl", "Export MusicXML").read_text()
        check(xml.lstrip().startswith("<?xml") and "<score-partwise" in xml, "export MusicXML of a compressed .mxl score")
    check(not errs, f"no page errors {errs[:2]}")
    b.close()

print("FAILED:" if failures else "ALL PASSED", *failures, sep="\n  ")
raise SystemExit(1 if failures else 0)
