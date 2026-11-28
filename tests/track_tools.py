"""Track renaming + image export. Usage: APP_URL=http://localhost:4173/ python3 tests/track_tools.py [out_dir]"""
import io
import os
import sys
import time
import zipfile

from PIL import Image
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4173/")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/track_tools"
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
fails = []


def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok:
        fails.append(msg)


def edge_white(img):
    """Mean brightness of the top and bottom 3 pixel rows (system cut through = dark pixels there)."""
    g = img.convert("L")
    w, h = g.size
    rows = lambda y0, y1: sum(g.crop((0, y0, w, y1)).getdata()) / (w * (y1 - y0))
    return rows(0, 3), rows(h - 3, h)


def export(pg, tracks_on, preset_label, name):
    pg.click("[aria-label='Score settings']")
    pg.click("text=Export images…")
    pg.wait_for_selector(".export-sheet")
    for cb in pg.query_selector_all(".export-track input"):
        label = cb.get_attribute("aria-label")
        want = label in tracks_on
        if cb.is_checked() != want:
            cb.click()
    pg.select_option("[aria-label='Image size']", label=preset_label)
    t = time.time()
    pg.click("text=Create images")
    pg.wait_for_function("/ready in/.test(document.querySelector('.export-sheet .ocr-status:nth-of-type(2)')?.textContent || '') || /ready in|failed/.test([...document.querySelectorAll('.export-sheet .ocr-status')].map(e => e.textContent).join(' '))", timeout=120000)
    status = " ".join(e.text_content() for e in pg.query_selector_all(".export-sheet .ocr-status"))
    with pg.expect_download() as dl:
        pg.click(".export-result button:has-text('Download')")
    path = os.path.join(OUT, name + "-" + dl.value.suggested_filename)
    dl.value.save_as(path)
    pg.click(".export-sheet >> text=Close")
    imgs = []
    if path.endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            for n in sorted(z.namelist()):
                if n.endswith(".png"):
                    data = z.read(n)
                    open(os.path.join(OUT, f"{name}-{n}"), "wb").write(data)
                    imgs.append((n, Image.open(io.BytesIO(data))))
    else:
        imgs.append((os.path.basename(path), Image.open(path)))
    return status, imgs, round(time.time() - t, 1)


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, accept_downloads=True)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(1200)

    # --- rename ---
    pg.click("text=Add sample score")
    pg.wait_for_selector(".score-card")
    pg.click(".score-card")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.click(".mixer-btn")
    pg.click(".mixer-name >> nth=0")
    pg.fill(".rename-input", "Melody")
    pg.keyboard.press("Enter")
    pg.wait_for_timeout(1500)
    names = [e.text_content().replace(" ✎", "") for e in pg.query_selector_all(".mixer-name")]
    check(names[:2] == ["Melody", "Cello"], f"mixer names after rename: {names}")
    opts = [o.text_content() for o in pg.query_selector_all("[aria-label='Tracks shown'] option")]
    check("Melody" in opts, f"'Show' list: {opts}")
    check("Melody" in pg.inner_html(".at-surface"), "staff label 'Melody' rendered in the score")
    pg.keyboard.press("Escape")
    pg.reload()
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.click(".mixer-btn")
    names = [e.text_content().replace(" ✎", "") for e in pg.query_selector_all(".mixer-name")]
    check(names[:2] == ["Melody", "Cello"], f"names after reload: {names}")
    pg.keyboard.press("Escape")
    pg.goto(URL + "#/")
    pg.wait_for_selector(".score-card")
    card = pg.inner_text(".score-card")
    check("Melody" in card, f"library card shows rename: {card.splitlines()[2] if len(card.splitlines()) > 2 else card}")
    pg.fill(".search", "melody")
    pg.wait_for_timeout(300)
    check(len(pg.query_selector_all(".score-card")) == 1, "search finds renamed track")
    pg.fill(".search", "")

    # --- export: one track, both tracks (transposed +2) ---
    pg.click(".score-card")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    status, imgs, secs = export(pg, ["Melody"], "Phone landscape (2400×1080)", "ode-melody")
    check(len(imgs) >= 1 and all(i.size == (2400, 1080) for _, i in imgs), f"ode melody only: {len(imgs)} image(s) {[i.size for _, i in imgs]} in {secs}s | {status}")
    pg.click("[aria-label='Score settings']")
    pg.click("[aria-label='Transpose up']")
    pg.click("[aria-label='Transpose up']")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(800)
    status, imgs, secs = export(pg, ["Melody", "Cello"], "Phone landscape (2400×1080)", "ode-both-plus2")
    check(all(i.size == (2400, 1080) for _, i in imgs), f"ode both (+2): {len(imgs)} image(s) in {secs}s; names {[n for n, _ in imgs]}")

    # --- multi-staff fixture ---
    pg.goto(URL + "#/")
    pg.set_input_files("input[type=file]", os.path.join(HERE, "fixtures/complex/schubert-lied.gt.musicxml"))
    pg.wait_for_function("document.querySelectorAll('.score-card').length >= 2", timeout=20000)
    pg.click(".score-card >> nth=0")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.click(".mixer-btn")
    tracks = [e.text_content().replace(" ✎", "") for e in pg.query_selector_all(".mixer-name")]
    pg.keyboard.press("Escape")
    status, imgs, secs = export(pg, tracks, "Phone landscape (2400×1080)", "schubert")
    edges = [edge_white(i) for _, i in imgs]
    check(len(imgs) >= 1 and all(i.size == (2400, 1080) for _, i in imgs), f"schubert {tracks}: {len(imgs)} image(s) in {secs}s")
    check(all(t > 245 and btm > 245 for t, btm in edges), f"no system cut at image edges (top/bottom row brightness): {[(round(t), round(btm)) for t, btm in edges]}")

    # --- longer piece (13 bars: alphaTab shows its attribution, which must survive the slicing) ---
    pg.goto(URL + "#/")
    pg.set_input_files("input[type=file]", os.path.join(HERE, "fixtures/complex/joplin-rag.gt.musicxml"))
    pg.wait_for_function("document.querySelectorAll('.score-card').length >= 3", timeout=20000)
    pg.click(".score-card >> nth=0")
    pg.wait_for_selector(".at-surface svg", timeout=30000)
    pg.click(".mixer-btn")
    tracks = [e.text_content().replace(" ✎", "") for e in pg.query_selector_all(".mixer-name")]
    pg.keyboard.press("Escape")
    status, imgs, secs = export(pg, tracks, "Phone landscape (2400×1080)", "joplin")
    edges = [edge_white(i) for _, i in imgs]
    check(len(imgs) >= 1 and all(i.size == (2400, 1080) for _, i in imgs), f"joplin {tracks}: {len(imgs)} image(s) in {secs}s")
    check(all(t > 245 and btm > 245 for t, btm in edges), f"joplin: no system cut at image edges: {[(round(t), round(btm)) for t, btm in edges]}")

    print("page errors:", errs or "none")
    b.close()

print("\nRESULT:", "PASS" if not fails else f"{len(fails)} FAILED")
sys.exit(1 if fails else 0)
