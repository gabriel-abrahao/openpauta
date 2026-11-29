"""
Minimal local OMR (optical music recognition) server for OpenPauta.

Wraps homr (https://github.com/liebharc/homr): PDF/PNG/JPG in, MusicXML out.

    pip install homr onnxruntime        # GPU: onnxruntime-gpu
    homr --init                         # downloads models once (~80 MB)
    python server.py --port 8765

Then in the app: Library -> ⚙ -> OCR server URL = http://localhost:8765

Endpoints
  GET  /health          -> {"ok": true}
  POST /omr             body = file bytes, header X-Filename: name.pdf|png|jpg|<title>.pages.zip
                        (.pages.zip = several pages in order, made by the app)
                        optional header X-Lyrics: 0 = don't read lyrics under the staves
                        -> {"musicxml": "...", "pages": n, "title": "...", "warnings": [...]}

Uses only the standard library + homr's own dependencies (pypdfium2, Pillow).
"""
import argparse
import json
import mimetypes
import os
import subprocess
import sys
import tempfile
import threading
import webbrowser
import xml.etree.ElementTree as ET
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BYTES = 50 * 1024 * 1024
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}
FROZEN = getattr(sys, "frozen", False)  # True inside the packaged desktop app (PyInstaller)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
# homr runs in a child process (it is memory hungry and not thread safe): we re-invoke
# this same program with --homr, which works both from source and when packaged.
SELF_CMD = [sys.executable] if FROZEN else [sys.executable, str(Path(__file__).resolve())]
NO_WINDOW = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW: no console flashes on Windows


def pdf_to_images(pdf: Path, out_dir: Path, dpi: int = 300, only: list[int] | None = None, prefix: str = "page") -> list[Path]:
    """Render PDF pages (all, or the 1-based page numbers in `only`) to grayscale PNGs."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(str(pdf))
    paths = []
    for n in only or range(1, len(doc) + 1):
        img = doc[n - 1].render(scale=dpi / 72).to_pil().convert("L")
        p = out_dir / f"{prefix}-{n:03d}.png"
        img.save(p)
        paths.append(p)
    return paths


def bundle_to_images(data: bytes, out_dir: Path) -> list[Path]:
    """A page bundle from the app (<title>.pages.zip): original files + pages.json with the page order."""
    import io
    import zipfile

    z = zipfile.ZipFile(io.BytesIO(data))
    meta = json.loads(z.read("pages.json"))
    images: list[Path] = []
    for i, page in enumerate(meta["pages"], start=1):
        name = page["file"]
        if not name.startswith("files/") or ".." in name:
            raise ValueError(f"Bad page entry: {name}")
        suffix = Path(name).suffix.lower()
        src = out_dir / f"src-{i:03d}{suffix}"
        src.write_bytes(z.read(name))
        if suffix == ".pdf":
            images += pdf_to_images(src, out_dir, only=[int(page.get("page") or 1)], prefix=f"p{i:03d}")
        elif suffix in IMAGE_EXT:
            images.append(src)
        else:
            raise ValueError(f"Unsupported page type: {suffix}")
    return images


TITLE_DETECTION = True  # set by --no-title-detection
LYRICS = True  # set by --no-lyrics


def run_homr(image: Path, title: bool = False, lyrics: bool = True) -> Path:
    """Run homr on one page. With `title`, homr also reads the title above the first staff (RapidOCR);
    with `lyrics`, the text under the staves is added as lyrics (src/omr/py/lyrics.py)."""
    args = [
        *SELF_CMD, "--homr",
        *([] if title and TITLE_DETECTION else ["--no-title"]),
        *([] if lyrics and LYRICS else ["--no-lyrics"]),
        str(image),
    ]
    subprocess.run(args, check=True, capture_output=True, timeout=900, creationflags=NO_WINDOW)
    out = image.with_suffix(".musicxml")
    if not out.exists():
        raise RuntimeError(f"homr produced no output for {image.name}")
    return out


def merge_pages(files: list[Path]) -> tuple[ET.ElementTree, list[str]]:
    """Append the measures of each page to the first page's parts (matched by order)."""
    warnings: list[str] = []
    base = ET.parse(files[0])
    base_parts = base.getroot().findall("part")
    for n, f in enumerate(files[1:], start=2):
        parts = ET.parse(f).getroot().findall("part")
        if len(parts) != len(base_parts):
            warnings.append(f"Page {n}: {len(parts)} parts detected vs {len(base_parts)} on page 1; merged by order")
        for bp, p in zip(base_parts, parts):
            for m in p.findall("measure"):
                bp.append(m)
    for bp in base_parts:
        for i, m in enumerate(bp.findall("measure"), start=1):
            m.set("number", str(i))
    return base, warnings


def check_measures(tree: ET.ElementTree) -> list[str]:
    """Flag measures whose note durations don't add up to the time signature (common OMR error)."""
    bad = []
    for pi, part in enumerate(tree.getroot().findall("part"), start=1):
        divisions, beats, beat_type = 1, 4, 4
        for m in part.findall("measure"):
            a = m.find("attributes")
            if a is not None:
                if a.findtext("divisions"):
                    divisions = int(a.findtext("divisions"))
                if a.find("time") is not None and a.find("time").findtext("beats"):
                    beats = int(a.find("time").findtext("beats").split("+")[0])
                    beat_type = int(a.find("time").findtext("beat-type"))
            voices: dict[str, Fraction] = {}
            for note in m.findall("note"):
                if note.find("chord") is not None or note.find("grace") is not None:
                    continue
                v = note.findtext("voice", "1") + "/" + note.findtext("staff", "1")
                voices[v] = voices.get(v, Fraction(0)) + Fraction(int(note.findtext("duration", "0")), divisions)
            expected = Fraction(beats * 4, beat_type)
            if voices and max(voices.values()) > expected:
                bad.append(f"part {pi} m.{m.get('number')}")
    # Pickup/last bars are often legitimately short, so only over-full bars are flagged.
    return [f"{len(bad)} measure(s) with too many beats: " + ", ".join(bad[:12]) + (" …" if len(bad) > 12 else "")] if bad else []


def recognize(data: bytes, filename: str, lyrics: bool = True) -> dict:
    ext = Path(filename).suffix.lower()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        if filename.lower().endswith(".pages.zip"):
            images = bundle_to_images(data, tmp)
        elif ext == ".pdf":
            src = tmp / "input.pdf"
            src.write_bytes(data)
            images = pdf_to_images(src, tmp)
        elif ext in IMAGE_EXT:
            src = tmp / f"page-001{ext}"
            src.write_bytes(data)
            images = [src]
        else:
            raise ValueError(f"Unsupported file type: {ext}")
        if not images:
            raise ValueError("No pages found")
        outputs, skipped = [], []
        for i, p in enumerate(images, start=1):
            try:
                outputs.append(run_homr(p, title=i == 1, lyrics=lyrics))  # the title is on the first page
            except Exception:
                skipped.append(i)  # blank pages, covers, text-only pages
        if not outputs:
            raise RuntimeError("No music could be recognized on any page")
        tree, warnings = merge_pages(outputs)
        if skipped:
            warnings.insert(0, f"No music recognized on page(s) {', '.join(map(str, skipped))}")
        warnings += check_measures(tree)
        xml = ET.tostring(tree.getroot(), encoding="unicode")
        return {
            "musicxml": '<?xml version="1.0" encoding="UTF-8"?>\n' + xml,
            "pages": len(images),
            "title": (tree.getroot().findtext("work/work-title") or "").strip(),
            "warnings": warnings,
        }


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, obj: dict):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Filename, X-Lyrics")
        # Lets an https page (e.g. GitHub Pages) call this server on localhost / the LAN in Chrome.
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    static_dir: Path | None = None

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            return self._send(200, {"ok": True, "engine": "homr"})
        if self.static_dir is None:
            return self._send(404, {"error": "not found"})
        rel = path.lstrip("/") or "index.html"
        f = (self.static_dir / rel).resolve()
        if not f.is_relative_to(self.static_dir) or not f.is_file():
            f = self.static_dir / "index.html"
        body = f.read_bytes()
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        if f.suffix in (".mjs", ".js"):
            ctype = "text/javascript"
        elif f.suffix == ".webmanifest":
            ctype = "application/manifest+json"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path.rstrip("/") != "/omr":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= MAX_BYTES:
            return self._send(413, {"error": "file missing or too large"})
        name = self.headers.get("X-Filename", "upload.png")
        try:
            lyrics = self.headers.get("X-Lyrics", "1").strip() not in ("0", "false", "off")
            result = recognize(self.rfile.read(length), name, lyrics=lyrics)
            self._send(200, result)
        except Exception as e:  # report to the app instead of dropping the connection
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt, *args):
        sys.stderr.write("[omr] " + fmt % args + "\n")


def open_app_window(url: str) -> None:
    """Open the player in an app-style window (Edge/Chrome --app) if available, else the default browser."""
    if os.name == "nt":
        for exe in (
            r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe",
            r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
            r"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
            r"%LocalAppData%\Google\Chrome\Application\chrome.exe",
        ):
            exe = os.path.expandvars(exe)
            if os.path.exists(exe):
                subprocess.Popen([exe, f"--app={url}"])
                return
    webbrowser.open(url)


def _install_staff_systems() -> None:
    """Same homr fixes as the in-browser OCR (systems with hidden staves), see src/omr/py/staff_systems.py."""
    try:
        import staff_systems  # bundled in the desktop app
    except ImportError:
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src" / "omr" / "py"))
        try:
            import staff_systems
        except ImportError:
            print("staff_systems.py not found: running homr without the hidden-staves fix", file=sys.stderr)
            return
    staff_systems.install()


def _install_lyrics():
    """Lyrics under the staves (src/omr/py/lyrics.py, shared with the in-browser OCR). None if unavailable."""
    try:
        import lyrics  # bundled in the desktop app; from source, _install_staff_systems() set the path

        lyrics.install()
        return lyrics
    except Exception as e:
        print(f"lyrics unavailable: {e}", file=sys.stderr)
        return None


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "--homr":  # child process mode, see SELF_CMD
        args = sys.argv[2:]
        with_lyrics = "--no-lyrics" not in args
        args = [a for a in args if a != "--no-lyrics"]
        sys.argv = ["homr", *args]
        _install_staff_systems()
        lyr = _install_lyrics() if with_lyrics else None
        from homr.main import main as homr_main

        homr_main()
        if lyr is not None:
            for img in (a for a in args if not a.startswith("-")):
                xml = Path(img).with_suffix(".musicxml")
                if xml.exists():
                    lyr.process(str(xml), img)  # best effort: never fails the page
        return

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1", help="use 0.0.0.0 to accept connections from your LAN")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--static", help="folder with the built web app to serve at / (default: bundled app if packaged)")
    ap.add_argument("--no-browser", action="store_true", help="don't open the app window on start")
    ap.add_argument("--no-title-detection", action="store_true", help="don't read song titles (slightly faster)")
    ap.add_argument("--no-lyrics", action="store_true", help="don't read lyrics under the staves (saves a few s per page)")
    a = ap.parse_args()
    global TITLE_DETECTION, LYRICS
    TITLE_DETECTION = not a.no_title_detection
    LYRICS = not a.no_lyrics

    static = Path(a.static) if a.static else (BUNDLE_DIR / "web" if (BUNDLE_DIR / "web").is_dir() else None)
    Handler.static_dir = static.resolve() if static else None
    url = f"http://{'localhost' if a.host in ('127.0.0.1', '0.0.0.0') else a.host}:{a.port}/"
    try:
        server = ThreadingHTTPServer((a.host, a.port), Handler)
    except OSError:
        # Already running (e.g. double-clicked twice): just open the window.
        print(f"Port {a.port} is in use; assuming OpenPauta is already running.")
        if Handler.static_dir and not a.no_browser:
            open_app_window(url)
        return
    print("OpenPauta" if Handler.static_dir else "OMR server", f"running at {url}", flush=True)
    print("Keep this window open while using the app. Close it to quit.", flush=True)
    if Handler.static_dir and not a.no_browser:
        threading.Timer(0.8, open_app_window, args=(url,)).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
