#!/usr/bin/env python3
"""Records the short workflow GIFs shown in the README (docs/gifs/*.gif).

Each GIF is a phone-sized (390×760 portrait; LANDSCAPE is 760×390) headless Chrome session driven by
Playwright and recorded as video, then cut and converted with ffmpeg. Loading waits are cut out, and
the OCR in ocr.gif is answered by a stubbed OCR server (fetch of <server>/omr, as in
tests/ocr_notification.py) after a few seconds, so only the wait is shortened, not the UI.

A tap indicator (a fading circle) is drawn by an init script so viewers can see the taps; it exists
only in these recordings, not in the app.

Usage:  npx vite build && npx vite preview --port 4290 &
        APP_URL=http://localhost:4290/ python3 scripts/make_gifs.py [play myvoice lyrics ocr]

Needs: playwright (Python), Chrome (CHROME, default /usr/bin/google-chrome), ffmpeg (FFMPEG, default
/usr/local/bin/ffmpeg or the one on PATH). Fixtures (public domain / written for the tests, see tests/fixtures/README.md):
complex/bach-chorale.gt.musicxml (retitled in a temp copy), lyrics/ode-to-joy-sung.musicxml,
multi/two-page-{a,b}.{png,musicxml}.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
OUT = ROOT / "docs" / "gifs"
APP = os.environ.get("APP_URL", "http://localhost:4290/")
CHROME = os.environ.get("CHROME", "/usr/bin/google-chrome")
FFMPEG = os.environ.get("FFMPEG") or ("/usr/local/bin/ffmpeg" if os.path.exists("/usr/local/bin/ffmpeg") else "ffmpeg")
FPS = 12
COLORS = 96
PORTRAIT = {"width": 390, "height": 760}
LANDSCAPE = {"width": 760, "height": 390}

# Tap indicator: window.__tap(x, y) shows a circle that grows and fades out. Recording only.
TAP_JS = """
window.__tap = (x, y) => {
  const d = document.createElement('div');
  d.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;
    background:rgba(60,110,230,.38);border:2px solid rgba(60,110,230,.85);pointer-events:none;
    z-index:2147483647;transition:opacity .45s ease-out .25s, transform .7s ease-out;transform:scale(.6)`;
  document.documentElement.append(d);
  requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform = 'scale(1.3)'; d.style.opacity = '0'; }));
  setTimeout(() => d.remove(), 1000);
};
"""

# Stubbed OCR server (as in tests/ocr_notification.py): server mode, POST <origin>/omr answers after
# window.__ocrDelay ms with window.__xml. Everything else in the app runs for real.
OCR_STUB_JS = """
(() => {
  localStorage.setItem('smp.settings', JSON.stringify({ omrServerUrl: location.origin + '/' }));
  const realFetch = window.fetch;
  window.__ocrDelay = 7000;
  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url, location.href).pathname === '/omr' && init && init.method === 'POST') {
      return new Promise((resolve, reject) => {
        const tm = setTimeout(() => resolve(new Response(JSON.stringify({ musicxml: window.__xml, pages: 2 }),
          { headers: { 'Content-Type': 'application/json' } })), window.__ocrDelay);
        init.signal?.addEventListener('abort', () => { clearTimeout(tm); reject(new DOMException('aborted', 'AbortError')); });
      });
    }
    return realFetch.apply(this, arguments);
  };
})();
"""


def video_time_of_red(video: Path) -> float:
    """Time (s) of the first mostly red frame of a recording."""
    w = h = 4
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(video), "-t", "10", "-vf", f"fps=50,scale={w}:{h}",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True, timeout=120).stdout
    n = w * h * 3
    for i in range(len(raw) // n):
        r, g, b = raw[i * n + n // 2: i * n + n // 2 + 3]
        if r > 200 and g < 60 and b < 60:
            return i / 50
    raise RuntimeError(f"sync mark not found in {video}")


class Clip:
    """One recorded browser context. keep()/cut() mark which parts of the video end up in the GIF."""

    def __init__(self, browser, name: str, viewport=PORTRAIT, init_scripts=()):
        self.name = name
        self.tmp = Path(tempfile.mkdtemp(prefix=f"gif-{name}-"))
        self.ctx = browser.new_context(
            viewport=viewport, screen=viewport, device_scale_factor=2, is_mobile=True, has_touch=True,
            record_video_dir=str(self.tmp), record_video_size=viewport,
        )
        self.ctx.add_init_script(TAP_JS)
        for s in init_scripts:
            self.ctx.add_init_script(s)
        self.pg: Page = self.ctx.new_page()
        self.t0 = time.monotonic()
        self.pg.set_default_timeout(60000)
        self.errors: list[str] = []
        self.pg.on("pageerror", lambda e: self.errors.append(str(e)))
        self.segments: list[list[float]] = []
        # Sync mark: the video's clock is not ours (it starts with the first painted frame), so paint a
        # red page at a known time and find it in the video later.
        self.pg.set_content("<body style='margin:0;background:#f00'></body>")
        self.pg.wait_for_timeout(100)
        self.t_red = self.now()
        self.pg.wait_for_timeout(400)

    def now(self) -> float:
        return time.monotonic() - self.t0

    def keep(self):
        if not self.segments or self.segments[-1][1] is not None:
            self.segments.append([self.now(), None])

    def cut(self):
        if self.segments and self.segments[-1][1] is None:
            self.segments[-1][1] = self.now()

    def wait(self, ms: int):
        self.pg.wait_for_timeout(ms)

    def mark(self, x: float, y: float):
        self.pg.evaluate("([x, y]) => window.__tap(x, y)", [x, y])
        self.wait(180)

    def tap(self, selector: str, after: int = 500):
        loc = self.pg.locator(selector).first
        loc.scroll_into_view_if_needed()
        box = loc.bounding_box()
        self.mark(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        loc.tap()
        self.wait(after)

    def tap_at(self, x: float, y: float, after: int = 500):
        self.mark(x, y)
        self.pg.touchscreen.tap(x, y)
        self.wait(after)

    def choose_files(self, selector: str, files, after: int = 500):
        """Taps a button that opens the file picker and 'picks' files in it."""
        with self.pg.expect_file_chooser() as fc:
            self.tap(selector, after=0)
        fc.value.set_files([str(f) for f in files])
        self.wait(after)

    def finish(self, max_mb: float = 1.5) -> Path:
        self.cut()
        video = self.pg.video
        self.ctx.close()
        src = Path(video.path())
        out = OUT / f"{self.name}.gif"
        shift = video_time_of_red(src) - self.t_red
        sel = "+".join(f"between(t,{a + shift:.2f},{b + shift:.2f})" for a, b in self.segments)
        colors = COLORS
        for _ in range(4):
            vf = (f"fps={FPS},select='{sel}',setpts=N/({FPS}*TB),scale=320:-1:flags=lanczos,split[a][b];"
                  f"[a]palettegen=max_colors={colors}:stats_mode=full[p];"
                  f"[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle")
            subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-filter_complex", vf, "-loop", "0", str(out)],
                           check=True, timeout=300)
            if out.stat().st_size <= max_mb * 1024 * 1024:
                break
            colors = int(colors * 0.75)
        shutil.rmtree(self.tmp, ignore_errors=True)
        print(f"  video clock offset {shift:+.2f} s")
        dur = sum(b - a for a, b in self.segments)
        print(f"{out.relative_to(ROOT)}: {out.stat().st_size / 1024:.0f} KB, ~{dur:.1f} s, {colors} colours"
              + (f", page errors: {self.errors}" if self.errors else ""))
        return out


def settle(c: Clip, ms: int = 900):
    """Waits (unrecorded) until no toast is showing and the score has been drawn."""
    c.pg.wait_for_function("!document.querySelector('#toast.show')", timeout=10000)
    c.wait(ms)


def boot(c: Clip, controlled=False):
    c.pg.goto(APP)
    if controlled:
        c.pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller", timeout=30000)
    c.pg.wait_for_selector("text=Add files")
    c.wait(800)


def open_score(c: Clip, card_text: str):
    """Opens a score from the library without recording the load; leaves recording cut."""
    c.pg.locator(f".score-card:has-text('{card_text}') .score-main").first.tap()
    c.pg.wait_for_selector(".play-btn:not([disabled])")
    c.pg.wait_for_selector(".at-surface svg")
    settle(c)


def import_quietly(c: Clip, files):
    c.pg.set_input_files("input[type=file]", [str(f) for f in files])
    c.pg.wait_for_selector(".score-card")
    c.wait(300)


def close_sheet(c: Clip, after: int = 500):
    """Taps the dimmed area above an open bottom sheet to close it."""
    top = c.pg.evaluate("Math.min(...[...document.querySelectorAll('.sheet')].filter(s => !s.hidden && s.offsetHeight)"
                        ".map(s => s.getBoundingClientRect().top), 9999)")
    if top >= 9999:  # already closed by the app
        return
    c.tap_at(c.pg.viewport_size["width"] / 2, max(20, min(170, top - 20)), after=after)


def chorale(tmp: Path) -> Path:
    """Bach chorale BWV 66.6 (SATB, public domain) with a readable title instead of the corpus file name."""
    xml = (FIX / "complex" / "bach-chorale.gt.musicxml").read_text()
    xml = xml.replace("<movement-title>bwv66.6.mxl</movement-title>", "<movement-title>Chorale BWV 66.6</movement-title>")
    xml = xml.replace('<creator type="composer">Music21</creator>', '<creator type="composer">J. S. Bach</creator>')
    p = tmp / "chorale-bwv66.6.musicxml"
    p.write_text(xml)
    return p


def two_page_xml() -> str:
    """What the OCR server would return for tests/fixtures/multi/two-page-{a,b}.png: both pages' ground truth, joined."""
    a = ET.fromstring((FIX / "multi" / "two-page-a.musicxml").read_bytes())
    b = ET.fromstring((FIX / "multi" / "two-page-b.musicxml").read_bytes())
    pa, pb = a.find("part"), b.find("part")
    n = len(pa.findall("measure"))
    for i, m in enumerate(pb.findall("measure")):
        m.set("number", str(n + i + 1))
        pa.append(m)
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(a, encoding="unicode")


# --- the GIFs -------------------------------------------------------------------------------------

def gif_play(browser, tmp: Path):
    c = Clip(browser, "play")
    boot(c)
    c.keep()
    c.wait(500)
    c.choose_files("text=Add files", [chorale(tmp)], after=900)
    c.tap(".score-card .score-main", after=250)
    c.cut()  # loading the score and the sounds
    c.pg.wait_for_selector(".at-surface svg")
    c.pg.wait_for_selector(".play-btn:not([disabled])")
    settle(c)
    c.keep()
    c.wait(500)
    c.tap(".play-btn", after=3000)
    c.tap(".mixer-btn", after=900)
    c.tap("[aria-label='Solo Alto']", after=1300)
    close_sheet(c, after=2200)
    return c.finish()


def gif_myvoice(browser, tmp: Path):
    c = Clip(browser, "myvoice")
    boot(c)
    import_quietly(c, [chorale(tmp)])
    open_score(c, "Chorale")
    c.keep()
    c.wait(500)
    c.tap(".mv-btn", after=600)
    c.tap("select[aria-label='My voice']", after=200)
    c.pg.select_option("select[aria-label='My voice']", label="Alto")
    c.wait(900)
    c.tap(".mv-sheet .seg:has-text('Mine + faded')", after=1100)
    close_sheet(c, after=500)
    c.tap(".play-btn", after=3800)
    return c.finish()


def gif_lyrics(browser, tmp: Path):
    c = Clip(browser, "lyrics", viewport=PORTRAIT)
    boot(c)
    import_quietly(c, [FIX / "lyrics" / "ode-to-joy-sung.musicxml"])
    open_score(c, "Ode to Joy")
    c.keep()
    c.wait(400)
    c.tap("[aria-label='Score settings']", after=600)
    c.tap(".seg[data-v='lyrics']", after=600)
    close_sheet(c, after=600)
    c.tap("button.piano-toggle", after=700)
    c.tap(".play-btn", after=5000)
    return c.finish()


def gif_ocr(browser, tmp: Path):
    c = Clip(browser, "ocr", init_scripts=[OCR_STUB_JS])
    boot(c, controlled=True)
    c.pg.evaluate("x => { window.__xml = x; }", two_page_xml())
    c.keep()
    c.wait(500)
    c.choose_files("text=Add files", [FIX / "multi" / "two-page-a.png", FIX / "multi" / "two-page-b.png"], after=0)
    c.pg.wait_for_selector(".combine-sheet")
    c.wait(1600)
    c.tap("text=Combine & read", after=0)
    c.pg.wait_for_selector(".ocr-panel")
    shown = c.now()
    c.wait(2600)
    c.cut()  # most of the (stubbed, 7 s) OCR wait; real on-device OCR takes ~40 s per page
    c.wait(int((shown + 5.6 - c.now()) * 1000))
    c.keep()  # the end of the progress, then the result
    c.pg.wait_for_selector(".ocr-panel", state="detached", timeout=30000)
    c.keep()
    c.wait(1300)
    c.tap(".score-card .score-main", after=250)
    c.cut()  # loading the score
    c.pg.wait_for_selector(".at-surface svg")
    c.pg.wait_for_selector(".play-btn:not([disabled])")
    settle(c)
    c.keep()
    c.wait(500)
    c.tap(".play-btn", after=2200)
    return c.finish()


GIFS = {"play": gif_play, "myvoice": gif_myvoice, "lyrics": gif_lyrics, "ocr": gif_ocr}


def main() -> int:
    wanted = sys.argv[1:] or list(GIFS)
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="gif-fixtures-"))
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=["--autoplay-policy=no-user-gesture-required"])
        for name in wanted:
            GIFS[name](browser, tmp)
        browser.close()
    shutil.rmtree(tmp, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
