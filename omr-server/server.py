"""
Minimal local OMR (optical music recognition) server for the Sheet Music Player.

Wraps homr (https://github.com/liebharc/homr): PDF/PNG/JPG in, MusicXML out.

    pip install homr onnxruntime        # GPU: onnxruntime-gpu
    homr --init                         # downloads models once (~80 MB)
    python server.py --port 8765

Then in the app: Library -> ⚙ -> OCR server URL = http://localhost:8765

Endpoints
  GET  /health          -> {"ok": true}
  POST /omr             body = file bytes, header X-Filename: name.pdf|png|jpg
                        -> {"musicxml": "...", "pages": n, "warnings": [...]}

Uses only the standard library + homr's own dependencies (pypdfium2, Pillow).
"""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BYTES = 50 * 1024 * 1024
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}
HOMR = shutil.which("homr") or "homr"


def pdf_to_images(pdf: Path, out_dir: Path, dpi: int = 300) -> list[Path]:
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(str(pdf))
    paths = []
    for i in range(len(doc)):
        img = doc[i].render(scale=dpi / 72).to_pil().convert("L")
        p = out_dir / f"page-{i + 1:03d}.png"
        img.save(p)
        paths.append(p)
    return paths


def run_homr(image: Path) -> Path:
    subprocess.run([HOMR, "--no-title", str(image)], check=True, capture_output=True, timeout=900)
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


def recognize(data: bytes, filename: str) -> dict:
    ext = Path(filename).suffix.lower()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        if ext == ".pdf":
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
                outputs.append(run_homr(p))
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
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Filename")
        # Lets an https page (e.g. GitHub Pages) call this server on localhost / the LAN in Chrome.
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/") in ("", "/health"):
            self._send(200, {"ok": True, "engine": "homr"})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/omr":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= MAX_BYTES:
            return self._send(413, {"error": "file missing or too large"})
        name = self.headers.get("X-Filename", "upload.png")
        try:
            result = recognize(self.rfile.read(length), name)
            self._send(200, result)
        except Exception as e:  # report to the app instead of dropping the connection
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt, *args):
        sys.stderr.write("[omr] " + fmt % args + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1", help="use 0.0.0.0 to accept connections from your LAN")
    ap.add_argument("--port", type=int, default=8765)
    a = ap.parse_args()
    print(f"OMR server on http://{a.host}:{a.port} (engine: homr)")
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()
