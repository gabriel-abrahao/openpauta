"""Render the fixtures with Verovio, hiding empty staves (condense), to PNG + PDF via headless Chrome.
Usage: <python with verovio> render.py  (writes next to this file; PNG/PDF need playwright + Chrome)"""
import subprocess, sys
from pathlib import Path
import verovio

HERE = Path(__file__).parent
OPTS = {"pageWidth": 2100, "pageHeight": 2970, "scale": 40, "breaks": "encoded", "condense": "auto",
        "condenseFirstPage": True, "systemDivider": "none", "adjustPageHeight": False, "header": "none", "footer": "none"}
svgs = {}
for name in ["piano-intro", "two-pages"]:
    tk = verovio.toolkit()
    tk.setOptions(OPTS)
    tk.loadFile(str(HERE / f"{name}.musicxml"))
    svgs[name] = [tk.renderToSVG(i) for i in range(1, tk.getPageCount() + 1)]
    print(name, "pages:", tk.getPageCount())
(HERE / "_svgs.py").write_text(repr(svgs))
subprocess.run([sys.argv[1] if len(sys.argv) > 1 else "python3", str(HERE / "_shoot.py")], check=True)
(HERE / "_svgs.py").unlink()
