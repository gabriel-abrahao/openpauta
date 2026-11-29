"""Rasterize Verovio SVGs (dict name -> [svg pages] in <dir>/_svgs.py) to PNG (+ PDF) with headless Chrome.
Usage: python3 shoot.py <dir> [--no-pdf]"""
import ast
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

out = Path(sys.argv[1])
svgs = ast.literal_eval((out / "_svgs.py").read_text())
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    pg = b.new_page(viewport={"width": 1050, "height": 1485}, device_scale_factor=2)
    for name, pages in svgs.items():
        for i, s in enumerate(pages, start=1):
            pg.set_content(f"<body style='margin:0;background:#fff'>{s.replace('<svg', '<svg style=\"width:1050px;height:auto\"', 1)}</body>")
            suffix = "" if len(pages) == 1 else f"-p{i}"
            pg.screenshot(path=str(out / f"{name}{suffix}.png"), full_page=True)
        if "--no-pdf" not in sys.argv:
            html = "".join(
                f"<div style='width:794px;height:1122px;overflow:hidden;break-after:page'>{s.replace('<svg', '<svg style=\"width:794px;height:auto\"', 1)}</div>"
                for s in pages
            )
            pg.set_content(f"<body style='margin:0;background:#fff'>{html}</body>")
            pg.pdf(path=str(out / f"{name}.pdf"), width="210mm", height="297mm", print_background=True)
    b.close()
