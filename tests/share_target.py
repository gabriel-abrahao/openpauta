"""
Simulates Android "Share to" (Web Share Target) in headless Chrome.

Usage:  npm run build && npx vite preview --port 4180 &
        APP_URL=http://localhost:4180/ python3 tests/share_target.py [musicxml|png|pdf ...]

For each fixture it submits a multipart POST <form> to ./share-target from inside the app page,
so the service worker intercepts it exactly like a real share, then checks the import:
  - .musicxml: imported and opened directly
  - .png / .pdf: on-device OCR runs (consent sheet accepted if shown), score added as "needs review"
"""
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = os.environ.get("APP_URL", "http://localhost:4180/")
FIX = Path(__file__).parent / "fixtures" / "light"
CASES = {
    "musicxml": (FIX / "little-tune.musicxml", False),
    "png": (FIX / "little-tune.png", True),
    "pdf": (FIX / "little-tune.pdf", True),
}
wanted = sys.argv[1:] or list(CASES)

SUBMIT = """() => {
  const f = document.createElement('form');
  f.method = 'POST'; f.action = './share-target'; f.enctype = 'multipart/form-data';
  const i = document.createElement('input'); i.type = 'file'; i.name = 'files'; i.id = 'share-files';
  f.append(i); document.body.append(f);
}"""


def main() -> int:
    failures = 0
    with sync_playwright() as p:
        exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        b = p.chromium.launch(executable_path=exe)
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        pg = ctx.new_page()
        errors: list[str] = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(APP)
        pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)
        print("service worker controls the page")

        for name in wanted:
            path, ocr = CASES[name]
            pg.goto(APP + "#/")
            pg.wait_for_function("navigator.serviceWorker.controller", timeout=30000)
            pg.evaluate(SUBMIT)
            pg.set_input_files("#share-files", str(path))
            t0 = time.time()
            with pg.expect_navigation():
                pg.evaluate("document.querySelector('#share-files').form.submit()")
            consent = False
            deadline = t0 + (900 if ocr else 60)
            ok = False
            while time.time() < deadline:
                if pg.query_selector("text=Download & start"):
                    consent = True
                    pg.click("text=Download & start")
                if "#/score/" in pg.evaluate("location.hash"):
                    ok = True
                    break
                time.sleep(0.5)
            elapsed = time.time() - t0
            if ok:
                pg.wait_for_selector(".at-surface svg", timeout=30000)
                title = pg.text_content(".score-heading")
                status = ""
                if ocr:
                    pg.goto(APP + "#/")
                    pg.wait_for_selector(".score-card")
                    card = [c.inner_text() for c in pg.query_selector_all(".score-card") if path.stem in c.inner_text()]
                    status = "needs review" if card and "needs review" in card[0] else "MISSING needs-review badge"
                    ok = status == "needs review"
                print(f"[{name}] {'OK ' if ok else 'FAIL'} {elapsed:5.1f}s  opened '{title}'"
                      + (f"  ({status}{', consent sheet accepted, incl. engine download' if consent else ''})" if ocr else ""))
            else:
                print(f"[{name}] FAIL after {elapsed:.0f}s; toast: {pg.text_content('#toast') if pg.query_selector('#toast') else ''}")
            failures += 0 if ok else 1

        # A share without files (text/link) must not crash and must explain itself.
        pg.goto(APP + "#/")
        pg.evaluate("""() => { const f = document.createElement('form'); f.method = 'POST'; f.action = './share-target';
          f.enctype = 'multipart/form-data'; const t = document.createElement('input'); t.name = 'text'; t.value = 'hello';
          f.append(t); document.body.append(f); f.submit(); }""")
        pg.wait_for_function("(document.querySelector('#toast')?.textContent || '').includes('Only files')", timeout=15000)
        print("[text] OK  text-only share shows:", pg.text_content("#toast"))

        print("page errors:", errors or "none")
        b.close()
    return failures


if __name__ == "__main__":
    sys.exit(main())
