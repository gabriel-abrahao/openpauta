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

3. Staves of systems with fewer staves are placed by their labels ("Tenor 2", later "T2", read left
   of each staff with RapidOCR), else by clef and pitch range of the nearest full system; the
   bottom-most position is only the last tie-break. Two bracketed staves that homr read as one grand
   staff are split again when their labels name two voices ("T1"/"T2") or when a single staff of
   another system has no other place to go. The labels also name the parts (see section below).

Limits: needs the systemic bar line to be visible (true for standard engraving, also when it is
grey/blurred from a screenshot); if a reduced system's staves really belong to the upper parts,
the bottom-most guess (used only when labels, clef and pitch don't tell) is wrong; two staves
joined by a bracket may still be read as one two-staff part when they have no labels (e.g. "Part I"
/ "Part II" printed above the staves, which are not read). Labels are read only left of a staff;
treble-8 and treble clefs look the same to homr.
"""

from __future__ import annotations

import itertools
import re
import sys
import unicodedata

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
    global _part_names
    labelled, _part_names = _part_names, None
    if labelled:
        for i, part in enumerate(root.findall("part")):
            score_part = part_list.find(f"score-part[@id='{part.get('id')}']")
            if i < len(labelled) and labelled[i] and score_part is not None:
                old = score_part.findtext("part-name")
                names.get(old, []).remove(score_part) if score_part in names.get(old, []) else None
                score_part.find("part-name").text = labelled[i]
                inst = score_part.find("score-instrument")
                if inst is not None and inst.find("instrument-name") is not None:
                    inst.find("instrument-name").text = labelled[i]
                names.setdefault(labelled[i], []).append(score_part)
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

    original_parse = hm.parse_staffs

    def parse_staffs(debug, staffs, image, config, selected_staff=-1, **kwargs):
        try:
            return parse_staffs_with_labels(original_parse, debug, staffs, image, config, selected_staff, kwargs.get("page_to_input_image"))
        except Exception as e:  # never fail the page because of the heuristic
            _log("label-based part assignment skipped:", e)
            return original_parse(debug, staffs, image, config=config, selected_staff=selected_staff, **kwargs)

    hm.detect_staffs_in_image = detect_staffs_in_image
    hm.generate_xml = generate_xml
    hm.parse_staffs = parse_staffs
    sp._slots_in_layout = _slots_in_layout_bottom
    _installed = True


# ---------------------------------------------------------------- staff labels
#
# Systems that show only some of the parts (a solo before the choir enters, a piano intro) can be
# ambiguous: a single treble staff fits any of the four single-staff slots of an SATB/TTBB system.
# The label printed left of each staff ("Tenor 2", later "T2") says which part it is. We read it
# with RapidOCR's recognizer (no detector: the text left of a staff is cut out with connected
# components, ~20-50 ms per staff) and use it (a) to put the staves of partial systems into the
# right part and (b) to name the parts. Without labels, the clef and the pitch range of the
# neighbouring full system decide; the bottom-most slot is only the last tie-break.

LABELS = True  # read staff labels when a RapidOCR reader is available
_label_cache: dict[tuple, list[list[str]]] = {}
_part_names: list[str | None] | None = None  # per part, for tidy_parts (set by parse_staffs)


def _label_reader():
    try:
        import homr.title_detection as td

        if getattr(td, "_reader", None) is not None:
            return td._reader
    except Exception:
        pass
    try:
        import lyrics

        if lyrics._reader is not None:
            return lyrics._reader
        if lyrics.ENABLED and (lyrics.RAPIDOCR_PARAMS or "pyodide" not in sys.modules):
            return lyrics._get_reader()
    except Exception as e:
        _log("no text reader for staff labels:", e)
    return None


def _label_rows(gray: np.ndarray, staff, next_x: float) -> list[tuple[np.ndarray, int]]:
    """Crops of the text rows left of a staff (its label), right-most text block only, each with the
    staff it stands next to: 0, or for a grand staff 0 (upper) / 1 (lower) when the rows are split
    between the two staves (two voices on a brace: "S" / "A"), else 0 for all."""
    import cv2

    u = float(staff.average_unit_size)
    mid = (staff.min_y + staff.max_y) / 2
    half = max((staff.max_y - staff.min_y) / 2 + 1.0 * u, 4 * u)
    y0, y1 = int(max(0, mid - half)), int(min(gray.shape[0], mid + half))
    x1 = int(min(next_x, staff.min_x) - 0.4 * u)
    if x1 < 2 * u or y1 - y0 < 2 * u:
        return []
    crop = gray[y0:y1, :x1]
    background = float(np.median(gray))
    ink = (crop < min(background - 60, 160)).astype(np.uint8)
    # columns with ink over much of the band: brackets, braces, the systemic bar line (they may be
    # broken into short pieces in screenshots, so the components alone don't show them)
    tall = ink.sum(axis=0) > 0.4 * ink.shape[0]
    tall = np.convolve(tall.astype(float), np.ones(max(1, int(0.6 * u))), mode="same") > 0
    n, _lab, stats, _c = cv2.connectedComponentsWithStats(ink, connectivity=8)
    comps = [
        (int(x), int(y), int(w), int(h))
        for x, y, w, h, area in stats[1:]
        # letters: not taller than ~2.5 spaces (brackets/braces/bar lines are), not specks
        if 0.4 * u <= h <= 2.6 * u and w <= 4 * u and area >= 3 and x > 0 and y > 0 and y + h < ink.shape[0]
        and tall[x:x + w].mean() < 0.5
    ]
    if not comps:
        return []
    # the label is the right-most block of letters (things further left: page edge, scan shadows)
    comps.sort(key=lambda c: c[0] + c[2], reverse=True)
    block = [comps[0]]
    left = comps[0][0]
    for c in comps[1:]:
        if c[0] + c[2] >= left - 2.0 * u:
            block.append(c)
            left = min(left, c[0])
    # the label sits next to the staff: ignore stray marks far to the left of the staff
    if x1 - max(c[0] + c[2] for c in block) > 12 * u:
        return []
    # rows of text (a label may have two lines: "Tenor" / "1")
    block.sort(key=lambda c: c[1])
    rows: list[list[tuple[int, int, int, int]]] = []
    for c in block:
        if rows and c[1] < max(r[1] + r[3] for r in rows[-1]) - 0.3 * c[3]:
            rows[-1].append(c)
        else:
            rows.append([c])
    out = []
    for r in rows:
        if len(r) == 1 and r[0][3] < 0.6 * u and r[0][2] < 0.6 * u:
            continue  # a dot
        a = max(0, min(c[0] for c in r) - int(0.4 * u))
        b = min(crop.shape[1], max(c[0] + c[2] for c in r) + int(0.4 * u))
        top = max(0, min(c[1] for c in r) - int(0.4 * u))
        bot = min(crop.shape[0], max(c[1] + c[3] for c in r) + int(0.4 * u))
        centre = y0 + (min(c[1] for c in r) + max(c[1] + c[3] for c in r)) / 2
        out.append((crop[top:bot, a:b], centre))
    if staff.is_grandstaff:
        # rows next to the upper and next to the lower staff: one label per staff
        quarter = (staff.max_y - staff.min_y) / 4
        sides = [0 if c < mid else 1 for _, c in out]
        near = all(abs(c - (mid - quarter if sd == 0 else mid + quarter)) < 1.5 * quarter for (_, c), sd in zip(out, sides))
        if 0 in sides and 1 in sides and near:
            return [(crop, sd) for (crop, _), sd in zip(out, sides)]
    return [(crop, 0) for crop, _ in out]


def read_labels(staffs: list, image: np.ndarray) -> list[list[str]]:
    """For every system, the label text left of each of its staves ('' where none was read)."""
    key = (id(image), image.shape, tuple(round(float(s.min_y)) for row in staffs for s in row.staffs))
    if key in _label_cache:
        return _label_cache[key]
    empty = [["" for _ in row.staffs] for row in staffs]
    if not LABELS:
        return empty
    reader = _label_reader()
    if reader is None:
        return empty
    import time

    t0 = time.time()
    gray = _gray(image)
    result, calls = [], 0
    for row in staffs:
        texts = []
        for st in row.staffs:
            parts: list[tuple[str, int]] = []
            for crop, side in _label_rows(gray, st, st.min_x):
                if crop.size == 0:
                    continue
                try:
                    r = reader(np.dstack([crop] * 3), use_det=False, use_cls=False, use_rec=True)
                    calls += 1
                except Exception as e:
                    _log("label read failed:", e)
                    continue
                if r.txts and r.scores[0] >= 0.6:
                    parts.append((str(r.txts[0]).strip(), side))
            upper = " ".join(t for t, sd in parts if t and sd == 0)
            lower = " ".join(t for t, sd in parts if t and sd == 1)
            texts.append(f"{upper}/{lower}" if upper and lower else upper or lower)
        result.append(texts)
    _log(f"labels ({calls} reads, {time.time() - t0:.2f} s):", result)
    if len(_label_cache) > 8:
        _label_cache.clear()
    _label_cache[key] = result
    return result



# word (lower case, no accents/punctuation) -> (canonical, English full name)
_INSTRUMENTS = {}
for _names, _canon, _full in [
    ("soprano sopran sopr sop s soprani sopranos soprane sopraan discant diskant tiple", "S", "Soprano"),
    ("mezzo mezzosoprano mez mz ms", "Mz", "Mezzo-soprano"),
    ("alto alt a altos alti contralto contr ca", "A", "Alto"),
    ("tenor ten t tenore tenori tenors tenores tenoren", "T", "Tenor"),
    ("baritone bariton baritono bar br", "Bar", "Baritone"),
    ("bass bas b bs basso bassi basses bajo baixo baixos bajos basse bässe basse bassus", "B", "Bass"),
    ("voice voz voce stimme singstimme canto solo vocal", "V", "Voice"),
    ("piano pno pf pianoforte klavier kl pn", "Pno", "Piano"),
    ("organ org orgel orgao organo", "Org", "Organ"),
    ("part parte stimme voix", "Part", "Part"),
    ("men men's homens hombres manner", "Men", "Men"),
    ("women women's mulheres mujeres frauen", "Women", "Women"),
]:
    for _w in _names.split():
        _INSTRUMENTS.setdefault(_w, (_canon, _full))
_ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6}


def _fold(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)).lower()


def label_key(text: str) -> tuple[str, int | None] | None:
    """Normalised label: 'Tenor 2' ~ 'T2' ~ 'Ten. 2' ~ 'TII' ~ 'T. II' -> ('T', 2); 'Soprano' -> ('S', None).
    Unknown names keep their (folded) letters: 'Flute' -> ('flute', None). None for no/garbage text."""
    t = _fold(text).replace("’", "'")
    t = re.sub(r"[^a-z0-9' ]+", " ", t)
    words = t.split()
    if not words or len("".join(words)) > 30:
        return None
    number = None
    # the number: a trailing digit/roman numeral, also glued to the name ("t2", "tii", "tenor2")
    last = words[-1]
    m = re.fullmatch(r"([a-z']*?)(\d|i{1,3}|iv|vi?)", last)
    if m and (m.group(1) or len(words) > 1) and last not in _INSTRUMENTS:  # "alti", "tenori": plurals
        stem = m.group(1)
        if not stem or stem in _INSTRUMENTS or len(stem) >= 3:
            n = m.group(2)
            if not (stem == "" and len(words) == 1):
                number = int(n) if n.isdigit() else _ROMAN[n]
                words = words[:-1] + ([stem] if stem else [])
    if not words:
        return None
    canon = [(_INSTRUMENTS[w][0] if w in _INSTRUMENTS else w) for w in words]
    canon = [c for c in canon if c not in ("Part",)] or ["Part"]
    name = "+".join(canon)
    if not re.search(r"[a-zA-Z]", name) or (name.islower() and len(name) < 3):
        return None
    return name, number


def _full_name(texts: list[str], all_texts: list[str]) -> str | None:
    """Display name for a part from its labels: the longest (full) one; an abbreviation becomes the
    full name seen for the same voice type elsewhere ('T1' + 'Tenor 2' -> 'Tenor 1')."""
    texts = [t for t in texts if label_key(t)]
    if not texts:
        return None
    split = [t.split("/") for t in texts if t.count("/") == 1]
    if split:  # one label per staff of a two-staff part: "S/A" -> "Soprano/Alto"
        pieces = [_full_name([sp[i] for sp in split], all_texts) for i in range(2)]
        return "/".join(p or "?" for p in pieces)
    key = label_key(texts[0])
    for t in sorted(texts, key=len, reverse=True):
        if label_key(t) == key and _is_full(t):
            return _tidy(t)
    canon, number = key
    # a full name of the same voice type elsewhere on the page ("Tenor 2" for "T1")
    for t in sorted(all_texts, key=len, reverse=True):
        k = label_key(t)
        if k and k[0] == canon and _is_full(t):
            word = re.sub(r"\s*(\d|\b[IVX]+\b)\s*$", "", _tidy(t)).strip()
            return f"{word} {number}" if number else word
    full = [f for c, f in _INSTRUMENTS.values() if c == canon]
    if full:
        return f"{full[0]} {number}" if number else full[0]
    return _tidy(max(texts, key=len))


def _is_full(text: str) -> bool:
    words = re.findall(r"[^\W\d_]+", text)
    return any(len(w) >= 4 for w in words) and "." not in text


def _tidy(text: str) -> str:
    text = re.sub(r"([^\W\d_]{3,})(\d)$", r"\1 \2", text.strip())  # "Tenor2" (OCR dropped the space)
    return re.sub(r"\s+", " ", text).strip().rstrip(".:")


# ---------------------------------------------------------------- part assignment


_STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def _staff_profile(symbols: list) -> tuple[str | None, float | None]:
    """(clef signs, median written pitch in semitones of the upper staff) of a parsed staff; the clef
    signs are 'G', 'F'… or for a grand staff upper + lower ('GF' = piano)."""
    upper, lower, pitches = None, None, []
    for s in symbols:
        if s.rhythm.startswith("clef"):
            sign = s.rhythm.split("_", 1)[1][:1]
            if "lower" in (s.position or ""):
                lower = lower or sign
            else:
                upper = upper or sign
        if s.rhythm.startswith("note") and "lower" not in (s.position or ""):
            m = re.match(r"([A-G])(\d)", s.pitch or "")
            if m:
                pitches.append(12 * int(m.group(2)) + _STEP[m.group(1)])
    clef = (upper or "") + (lower or "") if upper or lower else None
    return clef, (float(np.median(pitches)) if pitches else None)


def _candidates(row: tuple[bool, ...], layout: tuple[bool, ...]) -> list[tuple[int, ...]]:
    return [
        slots
        for slots in itertools.combinations(range(len(layout)), len(row))
        if all(layout[slot] == g for slot, g in zip(slots, row, strict=True))
    ]


def _label_score(a: tuple | None, b: tuple | None) -> float:
    if a is None or b is None:
        return 0.0
    if a == b:
        return 10.0
    if a[0] == b[0]:
        if a[1] is None or b[1] is None:
            return 4.0  # "Tenor" vs "T2": probably, but weaker
        return -10.0  # T1 vs T2
    return -10.0


def choose_slots(candidates, staves, slot_labels, slot_profiles) -> tuple[tuple[int, ...], str]:
    """Best candidate placement of a partial system's staves (staves: [(label_key, clef, pitch)])."""
    scored = []
    for slots in candidates:
        score, why = 0.0, set()
        for (key, clef, pitch), slot in zip(staves, slots, strict=True):
            ls = max((_label_score(key, k) for k in slot_labels[slot]), default=0.0)
            if ls:
                why.add("label")
            score += ls
            ref_clef, ref_pitch = slot_profiles[slot]
            if clef and ref_clef:
                score += 3.0 if clef == ref_clef else -6.0
                why.add("clef")
            if pitch is not None and ref_pitch is not None:
                score -= abs(pitch - ref_pitch) / 4.0  # a major third off costs as much as 1 point
                why.add("pitch")
        scored.append((score, slots, why))
    best = max(s for s, _, _ in scored)
    ties = [c for c in scored if c[0] >= best - 1e-6]
    score, slots, why = max(ties, key=lambda c: c[1])  # tie: bottom-most (hidden upper staves)
    return slots, "+".join(sorted(why)) if len(ties) == 1 and why else "bottom-most guess"


def parse_staffs_with_labels(original, debug, staffs, image, config, selected_staff=-1, page_to_input_image=None):
    """homr's parse_staffs, with the staves of partial systems placed by label, clef and pitch range."""
    global _part_names
    from homr.staff_parsing import _clean_up_voice, _measure_rests_like, parse_staff_image, StaffRegions
    from homr.system_repair import _layout

    kwargs = {} if page_to_input_image is None else {"page_to_input_image": page_to_input_image}
    _part_names = None
    try:
        labels = read_labels(staffs, image)
    except Exception as e:
        _log("labels skipped:", e)
        labels = [["" for _ in row.staffs] for row in staffs]
    staffs, labels = split_voice_pairs(staffs, labels)
    layouts = [_layout(row) for row in staffs]
    largest = max(layouts, key=len)
    sizes = {len(lay) for lay in layouts}
    plain = (
        len(sizes) == 1
        or selected_staff >= 0
        or any(len(lay) == len(largest) and lay != largest for lay in layouts)
        or any(not _candidates(lay, largest) for lay in layouts)
    )
    if plain:
        result = original(debug, staffs, image, config, selected_staff, **kwargs)
        if len(sizes) == 1:
            _part_names = _names_for_slots([[(row_labels[k], k) for k in range(len(row_labels))] for row_labels in labels], len(largest))
        return result

    # parse every staff once (homr would do the same, just in another order)
    regions = StaffRegions(staffs)
    parsed: dict[tuple[int, int], list] = {}
    i = 0
    for si, row in enumerate(staffs):
        for k, staff in enumerate(row.staffs):
            parsed[(si, k)] = parse_staff_image(debug, i, staff, image, regions, config, **kwargs)
            i += 1
    full_rows = [si for si, lay in enumerate(layouts) if lay == largest]
    n = len(largest)
    slot_labels = [set() for _ in range(n)]
    for si in full_rows:
        for k in range(n):
            key = label_key(labels[si][k])
            if key:
                slot_labels[k].add(key)
    profiles = {si: [_staff_profile(parsed[(si, k)]) for k in range(len(staffs[si].staffs))] for si in range(len(staffs))}
    parts: list[tuple[int, ...]] = []
    for si, lay in enumerate(layouts):
        if lay == largest:
            parts.append(tuple(range(n)))
            continue
        cands = _candidates(lay, largest)
        if len(cands) == 1:
            parts.append(cands[0])
            continue
        # reference: the nearest full system (the next one first: partial systems are mostly intros)
        ref = min(full_rows, key=lambda r: (abs(r - si), r < si))
        slot_profiles = []
        for k in range(n):
            clef, pitch = profiles[ref][k]
            if clef is None:  # the nearest full system had no clef read: any full system's
                clef = next((profiles[r][k][0] for r in full_rows if profiles[r][k][0]), None)
            slot_profiles.append((clef, pitch))
        staves = [(label_key(labels[si][k]),) + profiles[si][k] for k in range(len(lay))]
        slots, why = choose_slots(cands, staves, slot_labels, slot_profiles)
        _log(f"system {si + 1}: staves -> parts {[s + 1 for s in slots]} ({why})")
        parts.append(slots)
    eprint_parts = [tuple(s + 1 for s in p) for p in parts]
    _log("parts of the systems:", eprint_parts)
    _part_names = _names_for_slots(
        [[(labels[si][k], slot) for k, slot in enumerate(parts[si])] for si in range(len(staffs))], n
    )
    voices = []
    for voice in range(n):
        result_for_voice = []
        for si, slots in enumerate(parts):
            shown = [parsed[(si, k)] for k in range(len(slots)) if parsed[(si, k)]]
            if voice in slots:
                symbols = parsed[(si, slots.index(voice))] or None
            else:
                symbols = _measure_rests_like(shown[0], largest[voice]) if shown else None
            if symbols is None:
                continue
            result_for_voice.extend(symbols)
            from homr.transformer.vocabulary import EncodedSymbol

            result_for_voice.append(EncodedSymbol("newline"))
        voices.append(_clean_up_voice(result_for_voice))
    return voices


_KEYBOARD = {"Pno", "Org"}


def _split_row(row, labels: list[str], which) -> tuple[object, list[str]]:
    from homr.model import MultiStaff

    new_staffs, new_labels = [], []
    for st, lab in zip(row.staffs, labels, strict=True):
        halves = st.split() if st.is_grandstaff and which(st, lab) else None
        if halves:
            new_staffs.extend(halves)
            pieces = lab.split("/") if lab.count("/") == 1 else [lab, ""]
            new_labels.extend(pieces)
        else:
            new_staffs.append(st)
            new_labels.append(lab)
    return MultiStaff(new_staffs, row.connections), new_labels


def split_voice_pairs(staffs: list, labels: list[list[str]]) -> tuple[list, list[list[str]]]:
    """homr reads two bracketed staves as one grand staff ("T1/T2"), which hides that a solo system's
    single staff is one of them. Split such pairs back into two staves:
    - when their labels name two different voices (not a keyboard instrument), and
    - when a system has a single (not grand) staff but the largest systems have no such slot: then
      the pairs of the largest systems (and of other systems where needed) are split."""
    from homr.system_repair import _layout

    def labelled_pair(st, lab):
        if lab.count("/") != 1:
            return False
        a, b = (label_key(x) for x in lab.split("/"))
        return bool(a and b and a != b and a[0] not in _KEYBOARD and b[0] not in _KEYBOARD)

    rows = [_split_row(row, lab, labelled_pair) for row, lab in zip(staffs, labels, strict=True)]
    staffs, labels = [r for r, _ in rows], [lab for _, lab in rows]
    layouts = [_layout(row) for row in staffs]
    largest = max(layouts, key=len)
    if len({len(lay) for lay in layouts}) > 1 and any(not _candidates(lay, largest) for lay in layouts):
        # a single staff with nowhere to go: split all pairs whose labels don't say "keyboard"
        def not_keyboard(st, lab):
            k = label_key(lab.split("/")[0]) if lab else None
            return not (k and k[0] in _KEYBOARD)

        rows = [_split_row(row, lab, not_keyboard) if len(_layout(row)) > 1 or not any(_layout(row)) else (row, lab)
                for row, lab in zip(staffs, labels, strict=True)]
        new = [r for r, _ in rows]
        new_layouts = [_layout(r) for r in new]
        new_largest = max(new_layouts, key=len)
        if all(_candidates(lay, new_largest) for lay in new_layouts):
            _log("split bracketed staff pairs read as grand staves:", [len(r.staffs) for r in staffs], "->", [len(r.staffs) for r in new])
            staffs, labels = new, [lab for _, lab in rows]
    return staffs, labels


def _names_for_slots(rows: list[list[tuple[str, int]]], n: int) -> list[str | None] | None:
    by_slot: list[list[str]] = [[] for _ in range(n)]
    for row in rows:
        for text, slot in row:
            if text and slot < n:
                by_slot[slot].append(text)
    all_texts = [t for ts in by_slot for t in ts]
    if not all_texts:
        return None
    names = [_full_name(ts, all_texts) for ts in by_slot]
    return names if any(names) else None
