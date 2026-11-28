"""
Lyrics for OCR'd scores. homr reads the music but ignores the text under the staves; this module
adds it as MusicXML <lyric> elements after homr has written a page:

1. While homr detects the staves we keep their outlines (in the coordinates of the input image).
2. RapidOCR (already shipped for titles) reads all text on the page, with a box per character.
3. Text lines just below a staff are lyric candidates. Chord symbols, dynamics, tempo/expression
   words, bar numbers and instrument names are dropped. Several lines under one staff are verses.
4. Lines are split into syllables at spaces and hyphens ("Ci - ran - dei - ro").
5. Syllables are matched to the notes of the staff above by horizontal position (homr writes an
   approximate position for each note as an <!-- imgpos: x, y --> comment), keeping their order:
   a small dynamic programme which may leave notes without text (melismas) and drops syllables
   that have no note nearby.

Everything is best effort: any failure leaves homr's MusicXML unchanged.
"""

from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field

import numpy as np

ENABLED = True
_installed = False
_geometry: dict[str, list[list["StaffBox"]]] = {}  # image path -> systems -> staves
_reader = None  # RapidOCR instance (set up by the caller or lazily)
RAPIDOCR_PARAMS: dict | None = None  # model paths for RapidOCR (the browser sets them)


def _log(*args: object) -> None:
    print("[lyrics]", *args, file=sys.stderr)


@dataclass
class StaffBox:
    x0: float
    x1: float
    y0: float
    y1: float
    unit: float  # distance between two staff lines (input image pixels)


@dataclass
class Token:
    text: str
    x: float  # centre
    hyphen_after: bool = False  # the word continues on the next syllable
    hyphen_before: bool = False


@dataclass
class Line:
    y: float
    height: float
    tokens: list[Token] = field(default_factory=list)


# ---------------------------------------------------------------- homr hooks


def install() -> None:
    """Record staff geometry while homr detects staves (call after staff_systems.install())."""
    global _installed
    if _installed:
        return
    import homr.main as hm

    original_detect = hm.detect_staffs_in_image

    def detect_staffs_in_image(image_path, config):
        result = original_detect(image_path, config)
        try:
            multi_staffs, _image, _debug, _title, _n, to_input = result
            systems = []
            for ms in multi_staffs:
                boxes = []
                for st in ms.staffs:
                    x0, y0 = to_input((st.min_x, st.min_y))
                    x1, y1 = to_input((st.max_x, st.max_y))
                    _, u = to_input((0, st.average_unit_size))
                    _, u0 = to_input((0, 0))
                    boxes.append(StaffBox(x0, x1, y0, y1, max(4.0, abs(u - u0))))
                systems.append(boxes)
            _geometry[str(image_path)] = systems
        except Exception as e:  # never fail the page
            _log("geometry not recorded:", e)
        return result

    hm.detect_staffs_in_image = detect_staffs_in_image
    _installed = True


# ---------------------------------------------------------------- text reading


def _get_reader():
    global _reader
    if _reader is None:
        from rapidocr import RapidOCR

        _reader = RapidOCR(params=RAPIDOCR_PARAMS) if RAPIDOCR_PARAMS else RapidOCR()
    return _reader


_DYNAMICS = re.compile(r"^(p{1,4}|f{1,4}|m[pf]|sf+z?|sfp|fp|rf+z?|cresc\.?|dim\.?|decresc\.?|rit\.?|rall\.?|a tempo)$", re.I)
_CHORD = re.compile(r"^(N\.?C\.?|[A-H](#|b|♯|♭|is|es)?(m|maj|min|dim|aug|sus|add|°|ø|\+)?\d{0,2}(sus\d?|add\d+|b\d+|#\d+)*(/[A-H](#|b|♯|♭)?)?)$")
_NOISE = re.compile(r"^[\W\d_]+$")  # only digits/punctuation: bar numbers, noteheads read as 0, page numbers


def _is_chord_line(words: list[str]) -> bool:
    words = [w for w in words if w.strip()]
    return bool(words) and sum(bool(_CHORD.match(w)) for w in words) >= max(1, 0.6 * len(words))


def read_text(image) -> list[tuple[str, list[tuple[str, float, float]], float, float]]:
    """All text lines on the page: (text, [(word, x_left, x_right)], y_centre, height)."""
    r = _get_reader()(image, return_word_box=True)
    out = []
    if r.boxes is None:
        return out
    for box, txt, words in zip(r.boxes, r.txts, r.word_results):
        box = np.asarray(box, dtype=float)
        y = float(box[:, 1].mean())
        h = float(box[:, 1].max() - box[:, 1].min())
        ws = []
        for w in words:
            wb = np.asarray(w[2], dtype=float)
            ws.append((str(w[0]), float(wb[:, 0].min()), float(wb[:, 0].max())))
        out.append((str(txt), ws, y, h))
    return out


_SPLIT = re.compile(r"(-+|–|—|_+)")


def tokenize(words: list[tuple[str, float, float]]) -> list[Token]:
    """Split a line into syllables: words come from OCR word boxes; '-' joins syllables of one word.
    Syllable positions inside a word are estimated from the character counts."""
    tokens: list[Token] = []
    pending_hyphen = False
    for word, a, b in sorted(words, key=lambda w: w[1]):
        parts = [p for p in _SPLIT.split(word) if p != ""]
        n_chars = max(1, sum(len(p) for p in parts))
        pos = a
        for p in parts:
            w = (b - a) * len(p) / n_chars
            if _SPLIT.fullmatch(p):
                if p.startswith("-") or p in "–—":
                    if tokens:
                        tokens[-1].hyphen_after = True
                    pending_hyphen = True
                pos += w
                continue
            text = p.strip()
            if text == "0" and pending_hyphen:  # the syllable "o" read as a zero ("mel - o - dies")
                text = "o"
            if text and not _NOISE.match(text) and not _DYNAMICS.match(text):
                tokens.append(Token(text, pos + w / 2, hyphen_before=pending_hyphen))
            pending_hyphen = False
            pos += w
    return tokens


# ---------------------------------------------------------------- assignment


def _lines_for_staff(staff: StaffBox, next_top: float, texts) -> list[Line]:
    """Lyric lines directly below a staff, top to bottom (= verses)."""
    lo = staff.y1 + 0.3 * staff.unit
    hi = min(next_top - 0.5 * staff.unit, staff.y1 + 14 * staff.unit)
    cands = []
    for txt, chars, y, h in texts:
        if not (lo <= y <= hi):
            continue
        xs = [a for _, a, _ in chars] or [0]
        if max(xs) < staff.x0 or min(xs) > staff.x1 + staff.unit:
            continue
        # keep only the characters inside the staff's width (instrument names / bar numbers stick out left)
        chars = [c for c in chars if c[1] >= staff.x0 - 0.5 * staff.unit]
        words = txt.split()
        if _is_chord_line(words):
            continue
        cands.append((y, h, chars))
    # group fragments into lines by y
    cands.sort(key=lambda c: c[0])
    lines: list[Line] = []
    for y, h, chars in cands:
        if lines and abs(y - lines[-1].y) < 0.6 * max(h, lines[-1].height):
            lines[-1].tokens.extend(tokenize(chars))
            continue
        lines.append(Line(y, h, tokenize(chars)))
    # lyrics start close below the staff, verses follow each other closely; stop at a big gap
    out: list[Line] = []
    for ln in lines:
        ln.tokens = [t for t in ln.tokens if t.text]
        if not ln.tokens:
            continue
        limit = (staff.y1 + 6 * staff.unit) if not out else (out[-1].y + 2.2 * max(ln.height, out[-1].height))
        if ln.y > limit:
            break
        # expression text (italic words like "dolce") rarely spans the line; lyrics have several tokens
        if len(ln.tokens) == 1 and len(ln.tokens[0].text) > 3 and not out and _DYNAMICS.match(ln.tokens[0].text):
            continue
        ln.tokens.sort(key=lambda t: t.x)
        out.append(ln)
    return out


def align(tokens: list[Token], note_xs: list[float], unit: float) -> list[int | None]:
    """Monotonic matching syllable -> note index minimising |dx|; a syllable may stay unmatched."""
    m, k = len(tokens), len(note_xs)
    if m == 0 or k == 0:
        return [None] * m
    skip = 4.0 * unit  # cost of dropping a syllable
    INF = float("inf")
    # dp[i][j]: best cost using tokens[:i] and notes[:j]
    dp = np.full((m + 1, k + 1), INF)
    choice = np.zeros((m + 1, k + 1), dtype=np.int8)  # 0 skip note, 1 skip token, 2 match
    dp[0, :] = 0
    for i in range(1, m + 1):
        dp[i, 0] = dp[i - 1, 0] + skip
        choice[i, 0] = 1
        tx = tokens[i - 1].x
        for j in range(1, k + 1):
            best, how = dp[i, j - 1], 0
            if dp[i - 1, j] + skip < best:
                best, how = dp[i - 1, j] + skip, 1
            d = abs(tx - note_xs[j - 1])
            if d < 5 * unit and dp[i - 1, j - 1] + d < best:
                best, how = dp[i - 1, j - 1] + d, 2
            dp[i, j], choice[i, j] = best, how
    res: list[int | None] = [None] * m
    i, j = m, k
    while i > 0:
        how = choice[i, j]
        if how == 2:
            res[i - 1] = j - 1
            i, j = i - 1, j - 1
        elif how == 1 or j == 0:
            i -= 1
        else:
            j -= 1
    return res


_IMGPOS = re.compile(r"imgpos:\s*(-?[\d.]+),\s*(-?[\d.]+)")


def _note_position(note: ET.Element) -> tuple[float, float] | None:
    for child in note:
        if child.tag is ET.Comment:
            m = _IMGPOS.search(child.text or "")
            if m:
                return float(m.group(1)), float(m.group(2))
    return None


def _syllabic(t: Token) -> str:
    if t.hyphen_before and t.hyphen_after:
        return "middle"
    if t.hyphen_after:
        return "begin"
    if t.hyphen_before:
        return "end"
    return "single"


def _insert_lyric(note: ET.Element, verse: int, t: Token) -> None:
    ly = ET.Element("lyric", number=str(verse))
    ET.SubElement(ly, "syllabic").text = _syllabic(t)
    ET.SubElement(ly, "text").text = t.text
    # MusicXML order: ... notations, lyric, play, listen; comments may sit anywhere
    idx = len(note)
    for i, child in enumerate(note):
        if isinstance(child.tag, str) and child.tag in ("play", "listen"):
            idx = i
            break
    note.insert(idx, ly)


def add_lyrics(root: ET.Element, image, systems: list[list[StaffBox]]) -> int:
    """Adds <lyric> elements to the notes of root (in place). Returns the number of syllables placed."""
    staves = [(si, k, st) for si, sys_ in enumerate(systems) for k, st in enumerate(sys_)]
    if not staves:
        return 0
    # notes with a position, assigned to the nearest staff (by y, within the staff's x range)
    per_staff: dict[int, list[tuple[float, ET.Element]]] = {i: [] for i in range(len(staves))}
    for note in root.iter("note"):
        if note.find("rest") is not None or note.find("chord") is not None or note.find("grace") is not None:
            continue
        tie_stop = any(t.get("type") == "stop" for t in note.findall("tie")) and not any(
            t.get("type") == "start" for t in note.findall("tie")
        )
        if tie_stop:
            continue
        pos = _note_position(note)
        if pos is None:
            continue
        x, y = pos
        best, bd = None, float("inf")
        for i, (_, _, st) in enumerate(staves):
            if x < st.x0 - 2 * st.unit or x > st.x1 + 2 * st.unit:
                continue
            mid = (st.y0 + st.y1) / 2
            d = abs(y - mid)
            if d < bd:
                best, bd = i, d
        if best is not None and bd < (staves[best][2].y1 - staves[best][2].y0) / 2 + 6 * staves[best][2].unit:
            per_staff[best].append((x, note))
    texts = read_text(image)
    placed = 0
    for i, (si, k, st) in enumerate(staves):
        notes = sorted(per_staff[i], key=lambda n: n[0])
        if not notes:
            continue
        # the next staff below (same system or the next system), for the text band's lower edge
        below = [s.y0 for (_, _, s) in staves if s.y0 > st.y1 + st.unit and s.x0 < st.x1 and s.x1 > st.x0]
        next_top = min(below) if below else float("inf")
        lines = _lines_for_staff(st, next_top, texts)
        for verse, ln in enumerate(lines, start=1):
            match = align(ln.tokens, [x for x, _ in notes], st.unit)
            for t, j in zip(ln.tokens, match):
                if j is not None:
                    _insert_lyric(notes[j][1], verse, t)
                    placed += 1
    return placed


# ---------------------------------------------------------------- entry point


def process(xml_path: str, image_path: str) -> str:
    """Adds lyrics to the MusicXML file homr wrote for image_path (in place). Returns xml_path."""
    if not ENABLED:
        return xml_path
    systems = _geometry.pop(str(image_path), None)
    if not systems:
        return xml_path
    try:
        import time

        import cv2

        t0 = time.time()
        parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))
        tree = ET.parse(xml_path, parser=parser)
        image = cv2.imread(str(image_path))
        if image is None:
            return xml_path
        n = add_lyrics(tree.getroot(), image, systems)
        if n:
            tree.write(xml_path, encoding="unicode", xml_declaration=True)
        _log(f"{n} syllables in {time.time() - t0:.1f} s")
    except Exception as e:  # lyrics are a bonus: never fail the page
        _log("skipped:", e)
    return xml_path
