"""Headless smoke test. Usage: npm run build && npx vite preview --port 4173 & python3 tests/smoke.py [mxl-file]"""
import sys, os
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:4173/")
OUT = os.environ.get("OUT_DIR", "/tmp/smoke")
os.makedirs(OUT, exist_ok=True)
mxl = sys.argv[1] if len(sys.argv) > 1 else None

with sync_playwright() as p:
    exe = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
    b = p.chromium.launch(executable_path=exe, args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"{m.type}: {m.text}"))
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL)
    page.get_by_text("Add sample score").click()
    page.wait_for_selector(".score-card")
    if mxl:
        page.set_input_files("input[type=file]", mxl)
        page.wait_for_function("document.querySelectorAll('.score-card').length >= 2 || document.querySelector('#toast')?.textContent.includes('already')")
    print("toast:", page.text_content("#toast"))
    print("cards:", [c.inner_text().replace("\n", " | ") for c in page.query_selector_all(".score-card")])
    page.screenshot(path=f"{OUT}/library.png")
    page.click(".score-card")
    page.wait_for_selector(".at-surface svg, .at-surface canvas", timeout=20000)
    page.wait_for_timeout(1500)
    print("svg elements:", page.eval_on_selector_all(".at-surface svg", "e => e.length"))
    page.screenshot(path=f"{OUT}/score.png")
    extra = os.environ.get("EXTRA")
    if extra:
        exec(open(extra).read())
    print("console errors/warnings:", errors or "none")
    b.close()
