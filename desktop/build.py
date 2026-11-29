"""
Builds the standalone desktop app: Python + homr (OCR) + models + the web player, in one folder.

Prerequisites (done by .github/workflows/desktop.yml on Windows):
    npm ci && npm run build                     # web app -> dist/
    pip install homr onnxruntime pyinstaller
    homr --init                                 # downloads the ONNX models into the homr package
Then:
    python desktop/build.py                     # -> desktop/dist/OpenPauta/
"""
import os
import sys
from pathlib import Path

import PyInstaller.__main__

ROOT = Path(__file__).resolve().parent.parent
web = ROOT / "dist"
if not (web / "index.html").exists():
    sys.exit("Build the web app first: npm run build")

import homr  # noqa: E402

models = list(Path(homr.__file__).parent.rglob("*.onnx"))
if len(models) < 3:
    sys.exit("homr models missing: run `homr --init` first")

sep = os.pathsep
icon = ROOT / "desktop" / "icon.ico"
args = [
    str(ROOT / "omr-server" / "server.py"),
    "--name=OpenPauta",
    "--onedir",  # one folder: fast start-up, models are not unpacked on every launch
    "--noconfirm",
    "--console",  # a small console window doubles as the "app is running" indicator
    f"--distpath={ROOT / 'desktop' / 'dist'}",
    f"--workpath={ROOT / 'desktop' / 'build'}",
    f"--specpath={ROOT / 'desktop' / 'build'}",
    f"--add-data={web}{sep}web",
    "--collect-all=homr",  # code + ONNX models
    f"--paths={ROOT / 'src' / 'omr' / 'py'}",  # staff_systems.py: our homr fixes, shared with the web app
    "--hidden-import=staff_systems",
    "--hidden-import=lyrics",  # lyrics under the staves (src/omr/py/lyrics.py)
    "--collect-all=rapidocr",  # imported by homr (title detection) – config files
    "--collect-binaries=onnxruntime",
    "--exclude-module=tkinter",
    "--exclude-module=matplotlib",
]
if icon.exists():
    args.append(f"--icon={icon}")
PyInstaller.__main__.run(args)
print("Built:", ROOT / "desktop" / "dist" / "OpenPauta")
