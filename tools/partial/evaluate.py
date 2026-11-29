"""
Partial systems (staves hidden in some systems) through the server/desktop OCR path: which part each
system's staves went to, part names from the staff labels, verses per part.

Usage:
  <python with homr + rapidocr> tools/partial/evaluate.py [--port 8811] [NAME=IMAGE:EXPECTED.json ...]

Without arguments it scores the public fixture (tests/fixtures/partial/shanty.png, expected values
from its MusicXML) and the private samples when present (skipped otherwise):
  /home/claude/private-samples/wellerman/wellerman.jpg   + wellerman.partial.json next to it
  /home/claude/private-samples/cirandeiro-p1.png         + cirandeiro-p1.partial.json next to it

EXPECTED.json:
  {"parts": ["Tenor 1", "Tenor 2", ...] (null = any name),
   "partial": {"measures": [first, last], "part": 2, "verses": 4}}
  = in measures first..last only part 2 (1-based) has notes, and it has lyrics verses 1..4 there.
"""
import json
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = Path("/home/claude/private-samples")
DEFAULT = [
    ("shanty", ROOT / "tests/fixtures/partial/shanty.png", None),
    ("wellerman", PRIVATE / "wellerman/wellerman.jpg", PRIVATE / "wellerman/wellerman.partial.json"),
    ("cirandeiro", PRIVATE / "cirandeiro-p1.png", PRIVATE / "cirandeiro-p1.partial.json"),
]


def summary(xml: str) -> list[dict]:
    """Per part: name, notes per measure, clef signs per measure, verse numbers per measure."""
    root = ET.fromstring(xml.split("?>", 1)[-1] if xml.lstrip().startswith("<?xml") else xml)
    names = {sp.get("id"): sp.findtext("part-name") for sp in root.find("part-list").findall("score-part")}
    out = []
    for p in root.findall("part"):
        notes, clefs, verses = [], [], []
        for m in p.findall("measure"):
            ns = [n for n in m.findall("note") if n.find("rest") is None]
            notes.append(len(ns))
            clefs.append("".join(c.findtext("sign") or "" for a in m.findall("attributes") for c in a.findall("clef")))
            verses.append(sorted({int(ly.get("number", "1")) for n in ns for ly in n.findall("lyric")}))
        out.append({"name": names.get(p.get("id")), "notes": notes, "clefs": clefs, "verses": verses})
    return out


def expected_from_fixture() -> dict:
    gt = summary((ROOT / "tests/fixtures/partial/shanty.musicxml").read_text())
    solo = [i for i, p in enumerate(gt) if p["notes"][0]]
    last = next(m for m in range(len(gt[0]["notes"])) if any(p["notes"][m] for k, p in enumerate(gt) if k not in solo))
    return {"parts": [p["name"] for p in gt],
            "partial": {"measures": [1, last], "part": solo[0] + 1,
                        "verses": max(max(v) for v in gt[solo[0]]["verses"][:last] if v)}}


def score(parts: list[dict], exp: dict) -> list[tuple[bool, str]]:
    res = []
    names = [p["name"] for p in parts]
    want = exp.get("parts")
    if want:
        ok = len(names) == len(want) and all(w is None or w == n for w, n in zip(want, names))
        res.append((ok, f"part names {names} (expected {want})"))
    pe = exp.get("partial")
    if pe:
        a, b = pe["measures"]
        k = pe["part"] - 1
        with_notes = [i + 1 for i, p in enumerate(parts) if any(p["notes"][a - 1:b])]
        res.append((with_notes == [k + 1], f"measures {a}-{b}: notes in part(s) {with_notes} (expected {k + 1})"))
        if "verses" in pe and k < len(parts):
            got = sorted({v for vs in parts[k]["verses"][a - 1:b] for v in vs})
            res.append((got == list(range(1, pe["verses"] + 1)), f"verses on part {k + 1} in {a}-{b}: {got} (expected 1-{pe['verses']})"))
            others = sorted({i + 1 for i, p in enumerate(parts) if i != k and any(p["verses"][a - 1:b])})
            res.append((not others, f"no lyrics on other parts in {a}-{b} ({others})"))
    return res


def describe(parts: list[dict]) -> str:
    lines = []
    for i, p in enumerate(parts, start=1):
        bars = " ".join(f"{m + 1}:{n}" + (f"[{c}]" if c else "") for m, (n, c) in enumerate(zip(p["notes"], p["clefs"])))
        verses = sorted({v for vs in p["verses"] for v in vs})
        lines.append(f"  P{i} {p['name']!r} verses {verses}: {bars}")
    return "\n".join(lines)


def main() -> int:
    args = sys.argv[1:]
    port = 8811
    if "--port" in args:
        port = int(args[args.index("--port") + 1])
        del args[args.index("--port"):args.index("--port") + 2]
    jobs = [(n, Path(i), Path(e) if e else None) for n, rest in (a.split("=", 1) for a in args)
            for i, e in [rest.split(":", 1) if ":" in rest else (rest, "")]] or DEFAULT
    srv = subprocess.Popen([sys.executable, str(ROOT / "omr-server/server.py"), "--port", str(port), "--no-browser"],
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    fails = 0
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1)
                break
            except Exception as e:
                if getattr(e, "code", None):  # any HTTP answer: the server is up
                    break
                time.sleep(0.5)
        for name, img, exp_file in jobs:
            if not img.exists() or (exp_file is not None and not exp_file.exists()):
                print(f"== {name}: skipped (sample or expected file missing)")
                continue
            exp = json.loads(exp_file.read_text()) if exp_file else expected_from_fixture()
            t0 = time.time()
            req = urllib.request.Request(f"http://127.0.0.1:{port}/omr", data=img.read_bytes(),
                                         headers={"X-Filename": "page" + img.suffix})
            res = json.loads(urllib.request.urlopen(req, timeout=900).read())
            parts = summary(res["musicxml"])
            print(f"== {name} ({time.time() - t0:.0f} s)\n{describe(parts)}")
            for ok, msg in score(parts, exp):
                fails += not ok
                print(("   OK   " if ok else "   FAIL ") + msg)
    finally:
        srv.terminate()
    print("FAILURES:", fails)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
