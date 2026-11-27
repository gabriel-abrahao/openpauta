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
    for name in WHEELS:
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
        shutil.copy2(m, OUT / "models" / m.name)
        model_info.append({"file": m.name, "dir": m.parent.name, "bytes": m.stat().st_size})

    for f in (ROOT / "src" / "omr" / "py").glob("*.py"):
        shutil.copy2(f, OUT / f.name)

    files = sorted(
        ({"path": str(p.relative_to(OUT)).replace("\\", "/"), "bytes": p.stat().st_size}
         for p in OUT.rglob("*") if p.is_file() and p.name != "manifest.json"),
        key=lambda f: (not f["path"].startswith("models/"), f["path"]),
    )
    total = sum(f["bytes"] for f in files)
    manifest = {
        "files": files,
        "homr": getattr(homr, "__version__", None) or _dist_version("homr"),
        "pyodide": version,
        "models": model_info,
        "wheels": WHEELS,
        "totalBytes": total,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"OCR assets ready in {OUT} ({total / 1e6:.0f} MB)")


def _dist_version(name):
    from importlib.metadata import version

    return version(name)


if __name__ == "__main__":
    main()
