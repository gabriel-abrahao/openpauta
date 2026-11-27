"""
Collects everything the in-browser OCR needs into public/omr/ (served at <base>/omr/):

  pyodide/   Python runtime (from node_modules/pyodide) + the wheels homr needs (numpy, opencv, pillow)
  models/    homr's 3 ONNX models
  homr.zip   homr's Python code (no models)
  *.py       our onnxruntime shim + driver
  manifest.json

Prerequisites: `npm ci`, `pip install homr onnxruntime`, `homr --init`.
Usage: python scripts/prepare-omr-assets.py
"""
import hashlib
import json
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "omr"
NM = ROOT / "node_modules"
WHEELS = ["numpy", "opencv-python", "pillow", "typing-extensions"]
# Song-title detection (homr uses RapidOCR): extra Pyodide packages + pure-Python wheels from PyPI.
TITLE_WHEELS = ["pyclipper", "shapely", "pyyaml", "six", "tqdm"]
TITLE_PYPI = ["omegaconf", "colorlog"]
RAPIDOCR_MODELS = ["PP-OCRv6_det_small.onnx", "PP-OCRv6_rec_small.onnx", "ch_ppocr_mobile_v2.0_cls_mobile.onnx"]


def main():
    import homr

    homr_dir = Path(homr.__file__).parent
    models = sorted(homr_dir.rglob("*.onnx"))
    models = [m for m in models if "_fp16" not in m.name]
    if len(models) != 3:
        sys.exit(f"Expected 3 homr models, found {len(models)}: run `homr --init`")

    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "pyodide").mkdir(parents=True)
    (OUT / "models").mkdir()

    # Pyodide runtime + wheels
    pyo = NM / "pyodide"
    for f in ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]:
        shutil.copy2(pyo / f, OUT / "pyodide" / f)
    version = json.loads((pyo / "package.json").read_text())["version"]
    lock = json.loads((pyo / "pyodide-lock.json").read_text())["packages"]
    for name in WHEELS + TITLE_WHEELS:
        fn = lock[name]["file_name"]
        url = f"https://cdn.jsdelivr.net/pyodide/v{version}/full/{fn}"
        print("download", url)
        data = urllib.request.urlopen(url, timeout=120).read()
        if hashlib.sha256(data).hexdigest() != lock[name]["sha256"]:
            sys.exit(f"checksum mismatch for {fn}")
        (OUT / "pyodide" / fn).write_bytes(data)

    # homr code + models
    with zipfile.ZipFile(OUT / "homr.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for p in homr_dir.rglob("*"):
            if p.is_file() and p.suffix != ".onnx" and "__pycache__" not in p.parts and ".coreml_cache" not in str(p):
                z.write(p, Path("homr") / p.relative_to(homr_dir))
    model_info = []
    for m in models:
        out = OUT / "models" / m.name
        if m.name.startswith(("segnet", "encoder")) and _quantize(m, out):
            print("weight-only int8:", m.name, f"{m.stat().st_size / 1e6:.0f} -> {out.stat().st_size / 1e6:.0f} MB")
        else:
            shutil.copy2(m, out)  # the decoder is already int8
        model_info.append({"file": m.name, "dir": m.parent.name, "pkg": f"homr/{m.parent.name}", "bytes": out.stat().st_size})

    # Title detection: RapidOCR code + its 3 small models (+ the recognizer's character list,
    # which onnxruntime-web can't read from model metadata) + pure-Python wheels.
    extra_wheels = _title_assets(model_info)

    for f in (ROOT / "src" / "omr" / "py").glob("*.py"):
        shutil.copy2(f, OUT / f.name)

    # Version everything except the models (whose names already contain a content hash) under
    # omr/v-<hash>/: the service worker caches /omr/ cache-first, so changed files need new URLs.
    h = hashlib.sha256()
    for p in sorted(x for x in OUT.rglob("*") if x.is_file() and "models" not in x.parts):
        h.update(str(p.relative_to(OUT)).encode())
        h.update(p.read_bytes())
    assets = f"v-{h.hexdigest()[:10]}"
    (OUT / assets).mkdir()
    for p in list(OUT.iterdir()):
        if p.name not in ("models", assets):
            shutil.move(str(p), OUT / assets / p.name)

    files = sorted(
        ({"path": str(p.relative_to(OUT)).replace("\\", "/"), "bytes": p.stat().st_size}
         for p in OUT.rglob("*") if p.is_file() and p.name != "manifest.json"),
        key=lambda f: (not f["path"].startswith("models/"), f["path"]),
    )
    total = sum(f["bytes"] for f in files)
    manifest = {
        "assets": assets + "/",
        "files": files,
        "homr": getattr(homr, "__version__", None) or _dist_version("homr"),
        "pyodide": version,
        "models": model_info,
        "wheels": WHEELS + TITLE_WHEELS,
        "extraWheels": extra_wheels,
        "titleDetection": bool(extra_wheels),
        "totalBytes": total,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"OCR assets ready in {OUT} ({total / 1e6:.0f} MB)")


def _title_assets(model_info: list) -> list:
    try:
        import rapidocr
    except ImportError:
        print("rapidocr not installed: no title detection")
        return []
    import onnxruntime as ort

    rdir = Path(rapidocr.__file__).parent
    with zipfile.ZipFile(OUT / "rapidocr.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for p in rdir.rglob("*"):
            if p.is_file() and p.suffix != ".onnx" and "__pycache__" not in p.parts:
                z.write(p, Path("rapidocr") / p.relative_to(rdir))
    for name in RAPIDOCR_MODELS:
        src = rdir / "models" / name
        if not src.exists():
            sys.exit(f"RapidOCR model missing: {src} (run homr once with title detection, or `python -c 'import rapidocr; rapidocr.RapidOCR()'`)")
        out = OUT / "models" / name
        if not ("_cls_" in name or not _quantize(src, out)):
            print("weight-only int8:", name, f"{src.stat().st_size / 1e6:.1f} -> {out.stat().st_size / 1e6:.1f} MB")
        else:
            shutil.copy2(src, out)
        meta = ort.InferenceSession(str(src), providers=["CPUExecutionProvider"]).get_modelmeta().custom_metadata_map
        info = {"file": name, "dir": "models", "pkg": "rapidocr/models", "bytes": out.stat().st_size}
        if meta:
            info["meta"] = dict(meta)
        model_info.append(info)
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([sys.executable, "-m", "pip", "download", "--no-deps", "--only-binary", ":all:", "-d", tmp, *TITLE_PYPI],
                       check=True, capture_output=True)
        wheels = sorted(Path(tmp).glob("*.whl"))
        for w in wheels:
            shutil.copy2(w, OUT / "pyodide" / w.name)
    return [w.name for w in wheels]


def _quantize(src: Path, dst: Path) -> bool:
    """Store segnet/encoder weights as int8 (~4x smaller download, same fp32 compute and accuracy).
    Needs `pip install onnx`; falls back to the original model without it."""
    try:
        import onnx  # noqa: F401
    except ImportError:
        print("onnx not installed: shipping full-size models")
        return False
    import subprocess

    subprocess.run([sys.executable, str(ROOT / "scripts" / "weight_only_int8.py"), str(src), str(dst)], check=True)
    return True


def _dist_version(name):
    from importlib.metadata import version

    return version(name)


if __name__ == "__main__":
    main()
