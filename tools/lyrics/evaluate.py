"""
Lyrics OCR evaluation: runs homr + our post-processing (staff_systems, lyrics) on page images and
compares the lyrics with ground-truth MusicXML.

Usage:
  <python with homr, rapidocr, music21> tools/lyrics/evaluate.py OUTDIR NAME=IMAGE:GT.musicxml ...

Metrics per page (all verses):
  text recall / precision : syllables found in reading order (difflib matching of normalized syllables)
  alignment               : of the ground-truth syllables on notes that homr also found (matched by
                            pitch sequence per part), the share attached to the right note
"""
import difflib
import json
import re
import shutil
import sys
import time
import warnings
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src" / "omr" / "py"))
warnings.filterwarnings("ignore")


def norm(t: str) -> str:
    return re.sub(r"[^\w]", "", t.lower())


def part_notes(path):
    """Per part: list of (midi, {verse: text}) for sounding notes (no rests, chord tops only)."""
    from music21 import converter

    s = converter.parse(str(path))
    parts = []
    for p in s.parts:
        seq = []
        for n in p.recurse().notes:
            midi = max(x.midi for x in n.pitches) if n.isChord else n.pitch.midi
            ly = {}
            for i, l in enumerate(n.lyrics, start=1):
                if l.text and norm(l.text):
                    ly[l.number or i] = norm(l.text)
            seq.append((midi, ly))
        parts.append(seq)
    return parts


def syllables(parts):
    by_verse = {}
    for seq in parts:
        for _, ly in seq:
            for v, t in ly.items():
                by_verse.setdefault(v, []).append(t)
    return by_verse


def _best_part(g, oc):
    best, br = None, -1.0
    for o in oc:
        r = difflib.SequenceMatcher(None, [m for m, _ in g], [m for m, _ in o], autojunk=False).ratio()
        if r > br:
            best, br = o, r
    return best


def score(gt_path, ocr_path):
    """Per voice: each ground-truth part with lyrics is paired with the OCR part whose pitches match best.
    recall/precision compare that part's syllables (per verse, in order); OCR syllables in parts not paired
    with any lyric part count against precision."""
    gt, oc = part_notes(gt_path), part_notes(ocr_path)
    tp = n_gt = n_oc = 0
    ok = tot = 0
    used = set()
    for g in gt:
        if not any(ly for _, ly in g):
            continue
        o = _best_part(g, oc)
        if o is None:
            n_gt += sum(len(ly) for _, ly in g)
            continue
        used.add(id(o))
        gs, os_ = syllables([g]), syllables([o])
        for v in set(gs) | set(os_):
            a, b = gs.get(v, []), os_.get(v, [])
            sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
            tp += sum(bl.size for bl in sm.get_matching_blocks())
            n_gt += len(a)
            n_oc += len(b)
        sm = difflib.SequenceMatcher(None, [m for m, _ in g], [m for m, _ in o], autojunk=False)
        for bl in sm.get_matching_blocks():
            for k in range(bl.size):
                gl, ol = g[bl.a + k][1], o[bl.b + k][1]
                for v, t in gl.items():
                    tot += 1
                    ok += ol.get(v) == t
    for o in oc:  # syllables in parts that have no lyrics in the ground truth
        if id(o) not in used:
            n_oc += sum(len(ly) for _, ly in o)
    return {
        "recall": tp / max(1, n_gt),
        "precision": tp / max(1, n_oc),
        "align": ok / max(1, tot),
        "gt_syllables": n_gt,
        "ocr_syllables": n_oc,
        "aligned_checked": tot,
    }


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    import staff_systems
    import lyrics

    staff_systems.install()
    lyrics.install()
    from homr.main import ProcessingConfig, process_image
    from homr.music_xml_generator import XmlGeneratorArguments

    cfg = ProcessingConfig(False, False, False, False, -1, False, False, False, False)
    results = {}
    for spec in sys.argv[2:]:
        name, rest = spec.split("=", 1)
        img, gt = rest.split(":", 1)
        local = out / (name + Path(img).suffix)
        shutil.copy(img, local)
        t0 = time.time()
        xml = process_image(str(local), cfg, XmlGeneratorArguments(False, None, None))
        t1 = time.time()
        lyrics.process(xml, str(local))
        t2 = time.time()
        r = score(gt, xml) if gt else {}
        r.update({"homr_s": round(t1 - t0, 1), "lyrics_s": round(t2 - t1, 1)})
        results[name] = r
        print(name, json.dumps({k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items()}), flush=True)
    (out / "results.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
