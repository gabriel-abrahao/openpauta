"""
Better grouping of staves into systems for homr (runtime patch; homr itself is unmodified).

Problem: homr connects staves into one system (MultiStaff) only via braces, brackets or bar
lines it detects between neighbouring staves. In scores with several instruments (e.g. two
voices + piano) the connection between the voices' bracket and the piano's brace is often
missed. Each group is then read as a separate "line" of a single part, so the voices' music
ends up as extra measures of the piano part. When systems hide empty staves (an intro with only
the piano), homr's own hidden-staff logic can't help, because it never sees the full systems.

Fix, installed by `install()`:
1. After staff detection, merge vertically consecutive staff groups into one system when
   - their staves start at the same x (within 2 staff-line spacings), and
   - a vertical line at that left edge covers >= 80 % of the gap between them (the "systemic
     bar line" that engraving rules put at the start of every multi-staff system; it is never
     drawn between separate systems).
2. When a system with fewer staves fits more than one position of the largest system (e.g. a
   piano-only intro system vs. a [voices, piano] system where both are two-staff groups), homr
   gives up and reads every staff on its own. We pick the bottom-most position instead: hidden
   staves are usually the upper ones (voices/solo instruments resting while the accompaniment
   plays).

Limits: needs the systemic bar line to be visible (true for standard engraving, also when it is
grey/blurred from a screenshot); if a reduced system's staves really belong to the upper parts,
the bottom-most guess is wrong; two staves joined by a bracket may still be read as one
two-staff part (e.g. "Part I/Part II" as one part with two staves).
"""

from __future__ import annotations

import itertools
import sys

import numpy as np

_installed = False


def _log(*args: object) -> None:
    print("[staff_systems]", *args, file=sys.stderr)


def _gray(image: np.ndarray) -> np.ndarray:
    return image if image.ndim == 2 else image.mean(axis=2).astype(np.uint8)


def _line_coverage(gray: np.ndarray, upper, lower) -> float:
    """Fraction of the gap between two staffs covered by a vertical line at their left edge."""
    a, b = upper.staffs[-1], lower.staffs[0]
    unit = float((a.average_unit_size + b.average_unit_size) / 2)
    if abs(a.min_x - b.min_x) > 2 * unit:
        return 0.0  # staffs of one system start at the same x
    x0 = min(a.min_x, b.min_x)
    y0 = int(max(a.grid[0].y) + 3)
    y1 = int(min(b.grid[0].y) - 3)
    if y1 - y0 < 4:
        return 0.0
    background = float(np.median(gray))
    dark = background - 60  # lines in screenshots/scans are often grey, not black
    best = 0.0
    for x in range(int(x0 - 2 * unit), int(x0 + unit) + 1):
        if 0 <= x < gray.shape[1]:
            best = max(best, float((gray[y0:y1, x] < dark).mean()))
    return best


def merge_connected_systems(multi_staffs: list, image: np.ndarray) -> list:
    from homr.model import MultiStaff

    if len(multi_staffs) < 2:
        return multi_staffs
    gray = _gray(image)
    rows = sorted(multi_staffs, key=lambda r: r.staffs[0].min_y)
    result = [rows[0]]
    merged_any = False
    for row in rows[1:]:
        coverage = _line_coverage(gray, result[-1], row)
        if coverage >= 0.8:
            prev = result.pop()
            result.append(MultiStaff(prev.staffs + row.staffs, prev.connections + row.connections))
            merged_any = True
        else:
            result.append(row)
    if merged_any:
        _log("merged staff groups into systems:", [len(r.staffs) for r in rows], "->", [len(r.staffs) for r in result])
    return result


def _slots_in_layout_bottom(row: tuple[bool, ...], layout: tuple[bool, ...]) -> tuple[int, ...] | None:
    matches = [
        slots
        for slots in itertools.combinations(range(len(layout)), len(row))
        if all(layout[slot] == is_grandstaff for slot, is_grandstaff in zip(slots, row, strict=True))
    ]
    if not matches:
        return None
    if len(matches) > 1:
        _log("ambiguous hidden staves, assuming the bottom ones are shown:", max(matches), "of", len(layout))
    return max(matches)  # lexicographically largest = the bottom-most staffs


_ATTR_ORDER = ["footnote", "level", "divisions", "key", "time", "staves", "part-symbol", "instruments", "clef"]


def _insert_ordered(attributes, element) -> None:
    """Insert a child into <attributes> respecting the MusicXML element order."""
    rank = _ATTR_ORDER.index(element.tag) if element.tag in _ATTR_ORDER else len(_ATTR_ORDER)
    for i, child in enumerate(list(attributes)):
        if child.tag in _ATTR_ORDER and _ATTR_ORDER.index(child.tag) > rank:
            attributes.insert(i, element)
            return
    attributes.append(element)


def tidy_parts(root) -> None:
    """
    Post-process homr's MusicXML (an ElementTree root):
    - a part that is hidden in the first system gets its clef(s)/key only later: copy them
      into measure 1 so the whole part is displayed and transposed correctly;
    - homr names every two-staff part "Piano" and every one-staff part "Voice": next to a real
      piano part (treble + bass clef), a two-staff part with two treble clefs is called "Voices";
      duplicate names are numbered ("Voice 1", "Voice 2").
    """
    import copy
    import xml.etree.ElementTree as ET

    part_list = root.find("part-list")
    if part_list is None:
        return
    names = {}
    clefs_by_part = {}
    for part in root.findall("part"):
        measures = part.findall("measure")
        if not measures:
            continue
        first_attr = measures[0].find("attributes")
        if first_attr is None:
            first_attr = ET.Element("attributes")
            measures[0].insert(0, first_attr)
        clefs, key = {}, None
        for m in measures:
            for a in m.findall("attributes"):
                for c in a.findall("clef"):
                    clefs.setdefault(c.get("number", "1"), c)
                if key is None and a.find("key") is not None:
                    key = a.find("key")
        first_clefs = {c.get("number", "1") for a in measures[0].findall("attributes") for c in a.findall("clef")}
        if key is not None and not any(a.find("key") is not None for a in measures[0].findall("attributes")):
            _insert_ordered(first_attr, copy.deepcopy(key))
        for number, clef in sorted(clefs.items()):
            if number not in first_clefs:
                _insert_ordered(first_attr, copy.deepcopy(clef))
        clefs_by_part[part.get("id")] = [clefs[n].findtext("sign") for n in sorted(clefs)]
    # A two-staff part with two treble clefs next to a real piano part (treble + bass) is most
    # likely two voices joined by a bracket; on its own it may well be a piano part.
    has_real_piano = any(signs == ["G", "F"] for signs in clefs_by_part.values())
    for part_id, signs in clefs_by_part.items():
        score_part = part_list.find(f"score-part[@id='{part_id}']")
        if score_part is None:
            continue
        if has_real_piano and signs == ["G", "G"]:
            score_part.find("part-name").text = "Voices"
            inst = score_part.find("score-instrument")
            if inst is not None:
                inst.find("instrument-name").text = "Voices"
                if inst.find("instrument-sound") is not None:
                    inst.find("instrument-sound").text = "voice"
            midi = score_part.find("midi-instrument")
            if midi is not None and midi.find("midi-program") is not None:
                midi.find("midi-program").text = "54"
        names.setdefault(score_part.findtext("part-name"), []).append(score_part)
    for name, parts in names.items():
        if len(parts) > 1:
            for i, sp in enumerate(parts, start=1):
                sp.find("part-name").text = f"{name} {i}"


def install() -> None:
    """Patch homr in this process (safe to call more than once)."""
    global _installed
    if _installed:
        return
    import homr.main as hm
    import homr.staff_parsing as sp

    original_detect = hm.detect_staffs_in_image

    def detect_staffs_in_image(image_path, config):
        multi_staffs, image, *rest = original_detect(image_path, config)
        try:
            multi_staffs = merge_connected_systems(multi_staffs, image)
        except Exception as e:  # never fail the page because of the heuristic
            _log("system merge skipped:", e)
        return (multi_staffs, image, *rest)

    original_generate = hm.generate_xml

    def generate_xml(*args, **kwargs):
        root = original_generate(*args, **kwargs)
        try:
            tidy_parts(root)
        except Exception as e:
            _log("part tidy-up skipped:", e)
        return root

    hm.detect_staffs_in_image = detect_staffs_in_image
    hm.generate_xml = generate_xml
    sp._slots_in_layout = _slots_in_layout_bottom
    _installed = True
