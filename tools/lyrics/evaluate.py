"""
Lyrics OCR evaluation: runs homr + our post-processing (staff_systems, lyrics) on page images and
compares the lyrics with ground-truth MusicXML.

Usage:
  <python with homr, rapidocr, music21> tools/lyrics/evaluate.py OUTDIR NAME=IMAGE:GT.musicxml ...
  OUTDIR keeps homr's raw output + staff geometry per page (NAME.homr.musicxml, NAME.geom.json): later runs
  with the same OUTDIR only redo the lyrics step (fast iteration). Delete them (or use --fresh) to rerun homr.
  --markdown prints a per-voice table for tools/lyrics/RESULTS.md.
  GT may also be an expected-syllables JSON (see score_expected), e.g. for private samples kept outside
  the repo; such entries are skipped when the file is missing.

Metrics per page (all verses):
  text recall / precision : syllables found in reading order (difflib matching of normalized syllables)
  alignment               : of the ground-truth syllables on notes that homr also found (matched by
                            pitch sequence per part), the share attached to the right note
  words                   : syllables joined into words (MusicXML syllabic begin/middle/end), share of
                            ground-truth words found in order (per verse)
  verses                  : verses with lyrics in the ground truth / in the OCR output, per voice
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


def part_notes(path, with_info=False):
    """Per part: list of (midi, {verse: text}) for sounding notes (no rests, chord tops only).
    with_info: also returns per part (name, {verse: [(text, syllabic)]})."""
    from music21 import converter

    s = converter.parse(str(path))
    parts, info = [], []
    for p in s.parts:
        seq, syl = [], {}
        for n in p.recurse().notes:
            midi = max(x.midi for x in n.pitches) if n.isChord else n.pitch.midi
            ly = {}
            for i, l in enumerate(n.lyrics, start=1):
                if l.text and norm(l.text):
                    v = l.number or i
                    ly[v] = norm(l.text)
                    syl.setdefault(v, []).append((norm(l.text), l.syllabic or "single"))
            seq.append((midi, ly))
        parts.append(seq)
        info.append((p.partName or "", syl))
    return (parts, info) if with_info else parts


def words_of(syl):
    """[(text, syllabic)] -> words as printed: a hyphen follows 'begin'/'middle' syllables (that is how
    engravers render it, even where the corpus has 'begin' followed by 'begin'/'single')."""
    out, cur = [], ""
    for t, sy in syl:
        cur += t
        if sy in ("single", "end"):
            out.append(cur)
            cur = ""
    if cur:
        out.append(cur)
    return out


def _matches(a, b):
    return sum(bl.size for bl in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks())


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
    (gt, gt_info), (oc, oc_info) = part_notes(gt_path, True), part_notes(ocr_path, True)
    tp = n_gt = n_oc = 0
    ok = tot = 0
    w_ok = w_gt = 0
    used = set()
    voices = []
    for gi, g in enumerate(gt):
        if not any(ly for _, ly in g):
            continue
        name, gsyl = gt_info[gi]
        o = _best_part(g, oc)
        vr = {"voice": name or f"part {gi + 1}", "gt": sum(len(ly) for _, ly in g), "found": 0, "ocr": 0,
              "aligned": 0, "checked": 0, "words_gt": 0, "words_found": 0,
              "verses_gt": len(gsyl), "verses_ocr": 0}
        voices.append(vr)
        if o is None:
            n_gt += vr["gt"]
            continue
        used.add(id(o))
        osyl = oc_info[oc.index(o)][1]
        vr["verses_ocr"] = len(osyl)
        gs, os_ = syllables([g]), syllables([o])
        for v in set(gs) | set(os_):
            a, b = gs.get(v, []), os_.get(v, [])
            m = _matches(a, b)
            tp += m
            vr["found"] += m
            n_gt += len(a)
            n_oc += len(b)
            vr["ocr"] += len(b)
            wa, wb = words_of(gsyl.get(v, [])), words_of(osyl.get(v, []))
            wm = _matches(wa, wb)
            vr["words_gt"] += len(wa)
            vr["words_found"] += wm
        w_ok += vr["words_found"]
        w_gt += vr["words_gt"]
        sm = difflib.SequenceMatcher(None, [m for m, _ in g], [m for m, _ in o], autojunk=False)
        for bl in sm.get_matching_blocks():
            for k in range(bl.size):
                gl, ol = g[bl.a + k][1], o[bl.b + k][1]
                for v, t in gl.items():
                    tot += 1
                    ok += ol.get(v) == t
                    vr["checked"] += 1
                    vr["aligned"] += ol.get(v) == t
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
        "words": w_ok / max(1, w_gt),
        "voices": voices,
    }


def score_expected(exp_path, ocr_path):
    """Scores against a hand-made expected-syllables JSON instead of a MusicXML ground truth (for samples
    that can't be shipped, e.g. tools/lyrics/RESULTS.md "private" rows):
        {"voices": [{"voice": "S", "syllables": ["Ode", "to", "Joy-", "ful", ...]}, ...]}   (verse 1, "x-" = hyphen follows)
    Each expected voice is paired with the unused OCR part whose verse-1 syllables match best. No note
    positions in the JSON, so "on right note" is not measured."""
    exp = json.loads(Path(exp_path).read_text())
    _, oc_info = part_notes(ocr_path, True)
    ocr_parts = [(name, syl.get(1, []) + syl.get("1", [])) for name, syl in oc_info]
    used: set[int] = set()
    voices = []
    tp = n_gt = 0
    w_ok = w_gt = 0
    for v in exp["voices"]:
        gsyl = [(norm(t), "begin" if t.endswith("-") else "single") for t in v["syllables"] if norm(t)]
        g = [t for t, _ in gsyl]
        best, bm = None, -1
        for i, (_, osyl) in enumerate(ocr_parts):
            if i not in used:
                m = _matches(g, [t for t, _ in osyl])
                if m > bm:
                    best, bm = i, m
        osyl = ocr_parts[best][1] if best is not None and bm > 0 else []
        if best is not None and bm > 0:
            used.add(best)
        wa, wb = words_of(gsyl), words_of(osyl)
        vr = {"voice": v["voice"], "gt": len(g), "found": max(bm, 0), "ocr": len(osyl), "aligned": 0, "checked": 0,
              "words_gt": len(wa), "words_found": _matches(wa, wb), "verses_gt": 1, "verses_ocr": int(bool(osyl))}
        voices.append(vr)
        tp += vr["found"]
        n_gt += vr["gt"]
        w_ok += vr["words_found"]
        w_gt += vr["words_gt"]
    n_oc = sum(len(o) for _, o in ocr_parts) + sum(
        sum(len(x) for k, x in syl.items() if k not in (1, "1")) for _, syl in oc_info)
    return {"recall": tp / max(1, n_gt), "precision": tp / max(1, n_oc), "align": float("nan"),
            "gt_syllables": n_gt, "ocr_syllables": n_oc, "aligned_checked": 0,
            "words": w_ok / max(1, w_gt), "voices": voices}


def main():
    flags = {a for a in sys.argv[1:] if a.startswith("--")}
    argv = [a for a in sys.argv[1:] if not a.startswith("--")]
    out = Path(argv[0])
    out.mkdir(parents=True, exist_ok=True)
    import staff_systems
    import lyrics

    staff_systems.install()
    lyrics.install()
    results = {}
    for spec in argv[1:]:
        name, rest = spec.split("=", 1)
        img, gt = rest.split(":", 1)
        local = out / (name + Path(img).suffix)
        raw, geom = out / f"{name}.homr.musicxml", out / f"{name}.geom.json"
        xml = str(out / f"{name}.musicxml")
        homr_s = None
        if "--fresh" in flags or not (raw.exists() and geom.exists()):
            from homr.main import ProcessingConfig, process_image
            from homr.music_xml_generator import XmlGeneratorArguments

            cfg = ProcessingConfig(False, False, False, False, -1, False, False, False, False)
            shutil.copy(img, local)
            t0 = time.time()
            xml = process_image(str(local), cfg, XmlGeneratorArguments(False, None, None))
            homr_s = round(time.time() - t0, 1)
            shutil.copy(xml, raw)
            geom.write_text(json.dumps([[st.__dict__ for st in sys_] for sys_ in lyrics._geometry[str(local)]]))
        else:
            shutil.copy(raw, xml)
            lyrics._geometry[str(local)] = [[lyrics.StaffBox(**d) for d in sys_] for sys_ in json.loads(geom.read_text())]
        t1 = time.time()
        lyrics.process(xml, str(local))
        if not gt:
            r = {}
        elif gt.endswith(".json"):
            if not Path(gt).exists():  # private samples are not in the repo
                print(name, "skipped: expected file missing", flush=True)
                continue
            r = score_expected(gt, xml)
        else:
            r = score(gt, xml)
        r.update({"homr_s": homr_s, "lyrics_s": round(time.time() - t1, 1)})
        results[name] = r
        print(name, json.dumps({k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items() if k != "voices"}), flush=True)
    (out / "results.json").write_text(json.dumps(results, indent=1))
    if "--markdown" in flags:
        print(markdown(results))


def markdown(results):
    pct = lambda a, b: f"{100 * a / b:.0f}%" if b else "–"
    rows = ["| fixture | voice | GT syll. | syll. recall | precision | on right note | words | verses GT/OCR |",
            "|---|---|---:|---:|---:|---:|---:|---|"]
    for name, r in results.items():
        for v in r.get("voices", []):
            rows.append(f"| {name} | {v['voice']} | {v['gt']} | {pct(v['found'], v['gt'])} | {pct(v['found'], v['ocr'])} | "
                        f"{pct(v['aligned'], v['checked'])} | {pct(v['words_found'], v['words_gt'])} | {v['verses_gt']}/{v['verses_ocr']} |")
    allv = [v for r in results.values() for v in r.get("voices", [])]
    tot = {k: sum(v[k] for v in allv) for k in ("gt", "found", "ocr", "aligned", "checked", "words_found", "words_gt")}
    rows.append(f"| **all** | {len(allv)} voices | {tot['gt']} | {pct(tot['found'], tot['gt'])} | {pct(tot['found'], tot['ocr'])} | "
                f"{pct(tot['aligned'], tot['checked'])} | {pct(tot['words_found'], tot['words_gt'])} | |")
    rows.append("")
    rows.append("| fixture | syll. recall | precision | on right note | words | homr s | lyrics s |")
    rows.append("|---|---:|---:|---:|---:|---:|---:|")
    for name, r in results.items():
        al = "–" if r["align"] != r["align"] else f"{100 * r['align']:.0f}%"
        rows.append(f"| {name} | {100 * r['recall']:.0f}% | {100 * r['precision']:.0f}% | {al} | "
                    f"{100 * r['words']:.0f}% | {r['homr_s'] if r['homr_s'] is not None else '(cached)'} | {r['lyrics_s']} |")
    return "\n".join(rows)


if __name__ == "__main__":
    main()
