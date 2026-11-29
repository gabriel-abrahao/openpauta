"""
Regenerates the OpenPauta icons from one motif: paper rounded square, four slightly wavy ink staff
lines (the third in coral) and an ink note head on the coral line.

    python scripts/make_icons.py      # needs playwright + Chrome (/usr/bin/google-chrome) and Pillow

Writes public/icons/{pauta.svg, pauta-mark.svg, icon-192.png, icon-512.png, icon-maskable-512.png,
apple-touch-icon.png, favicon-32.png} and desktop/icon.ico.
"""
import re
import tempfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAPER, INK, CORAL, LINE = "#F4EFE4", "#2B2A33", "#D85A30", "#E2D9C6"


def motif(scale=1.0, stroke=16, cx=256, cy=256):
    out = []
    for i, dy in enumerate([-84, -28, 28, 84]):
        a = 6 * (1 if i % 2 == 0 else -1)
        P = lambda x, y: f"{cx + x * scale:.1f} {cy + y * scale:.1f}"  # noqa: E731
        d = f"M {P(-152, dy)} C {P(-102, dy - a)} {P(-52, dy - a)} {P(0, dy)} S {P(102, dy + a)} {P(152, dy)}"
        col = CORAL if i == 2 else INK
        out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{stroke * scale:.1f}" stroke-linecap="round"/>')
    nx, ny = cx + 44 * scale, cy + 28 * scale
    out.append(f'<ellipse cx="{nx:.1f}" cy="{ny:.1f}" rx="{38 * scale:.1f}" ry="{28 * scale:.1f}" '
               f'transform="rotate(-22 {nx:.1f} {ny:.1f})" fill="{INK}"/>')
    return "\n  ".join(out)


def svg(body, title=True):
    t = "\n  <title>OpenPauta</title>" if title else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">{t}\n  {body}\n</svg>\n'


ROUNDED = f'<rect x="8" y="8" width="496" height="496" rx="112" fill="{PAPER}" stroke="{LINE}" stroke-width="4"/>'
SQUARE = f'<rect width="512" height="512" fill="{PAPER}"/>'
MAIN = svg(ROUNDED + "\n  " + motif())
SMALL = svg(f'<rect x="8" y="8" width="496" height="496" rx="112" fill="{PAPER}"/>' + "\n  " + motif(stroke=24))  # favicon / .ico
MASKABLE = svg(SQUARE + "\n  " + motif(0.72), title=False)  # motif inside the 80 % safe zone
APPLE = svg(SQUARE + "\n  " + motif(0.9), title=False)  # iOS rounds the corners itself


def main():
    icons = ROOT / "public" / "icons"
    (icons / "pauta.svg").write_text(MAIN)
    (icons / "pauta-mark.svg").write_text(SMALL)  # bolder lines: in-app logo and SVG favicon
    jobs = [(MAIN, 512, icons / "icon-512.png"), (MAIN, 192, icons / "icon-192.png"),
            (MASKABLE, 512, icons / "icon-maskable-512.png"), (APPLE, 180, icons / "apple-touch-icon.png"),
            (SMALL, 32, icons / "favicon-32.png")]
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        ico_src = Path(tmp) / "ico.png"
        jobs.append((SMALL, 256, ico_src))
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
        for src, size, out in jobs:
            pg = b.new_page(viewport={"width": size, "height": size})
            pg.set_content('<body style="margin:0">' + re.sub(r'width="512" height="512"', f'width="{size}" height="{size}"', src, count=1))
            pg.locator("svg").screenshot(path=str(out), omit_background=True)
            pg.close()
        b.close()
        Image.open(ico_src).save(ROOT / "desktop" / "icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    print("icons written")


if __name__ == "__main__":
    main()
