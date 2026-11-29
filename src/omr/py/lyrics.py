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
DEBUG = False  # log gap reads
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
    x0: float = 0.0  # left/right edge (estimated)
    x1: float = 0.0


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
                # a grand staff as its two staves: the text between them belongs to the upper one
                # (two voices on a bracket that homr read as one grand staff: "T1/T2")
                staffs = [half for st in ms.staffs for half in ((st.split() or (st,)) if st.is_grandstaff else (st,))]
                for st in staffs:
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
        try:  # share the instance homr's title detection may have loaded already
            import homr.title_detection as td

            _reader = td._reader
        except Exception:
            pass
    if _reader is None:
        from rapidocr import RapidOCR

        _reader = RapidOCR(params=RAPIDOCR_PARAMS) if RAPIDOCR_PARAMS else RapidOCR()
    return _reader


_DYNAMICS = re.compile(r"^(p{1,4}|f{1,4}|m[pf]|sf+z?|sfp|fp|rf+z?|cresc\.?|dim\.?|decresc\.?|rit\.?|rall\.?|a tempo)$", re.I)
_CHORD = re.compile(r"^(N\.?C\.?|[A-H](#|b|♯|♭|is|es)?(m|maj|min|dim|aug|sus|add|°|ø|\+)?\d{0,2}(sus\d?|add\d+|b\d+|#\d+)*(/[A-H](#|b|♯|♭)?)?)$")
# Performance instructions printed near the staff (italic text). A line is dropped when most of its
# words are such terms and at least one is unmistakably musical (common words like "a", "la", "come"
# also occur in lyrics).
_EXPRESSION_STRONG = {
    "molto", "tranquillo", "sempre", "melodia", "marcata", "marcato", "legato", "legatissimo", "dolce",
    "espressivo", "espress", "cantabile", "allegro", "allegretto", "andante", "andantino", "adagio",
    "moderato", "lento", "largo", "larghetto", "presto", "vivace", "grazioso", "ritardando", "rallentando",
    "accelerando", "crescendo", "diminuendo", "decrescendo", "morendo", "smorzando", "sostenuto", "tenuto",
    "simile", "accompagnamento", "accompagnamente", "langsam", "ruhig", "mässig", "mäßig", "lebhaft", "innig",
    "bewegt", "tempo", "rit", "ritard", "rall", "accel", "cresc", "dim", "poco", "più", "piu", "meno", "unis",
    "div", "tutti", "leggiero", "leggero", "agitato", "maestoso", "animato", "rubato", "pesante", "giocoso",
    "semplice", "misterioso", "calando", "perdendosi", "slowly", "gently", "freely", "lively", "moderately",
    "bossa", "swing", "ad", "lib", "fine", "coda", "segno",
}
_EXPRESSION_WEAK = {"a", "al", "la", "il", "e", "ed", "con", "come", "ma", "non", "troppo", "assai", "sotto",
                    "voce", "mezza", "quasi", "the", "with", "and", "sehr", "nicht", "zu", "etwas", "und", "mit",
                    "nova", "quick", "slow", "tempo", "primo", "i", "ii"}


def _is_expression_line(words: list[str]) -> bool:
    ws = [re.sub(r"[^\w]", "", w.lower()) for w in words]
    ws = [w for w in ws if w]
    if not ws or len(ws) > 6:
        return False
    strong = sum(w in _EXPRESSION_STRONG for w in ws)
    known = sum(w in _EXPRESSION_STRONG or w in _EXPRESSION_WEAK for w in ws)
    return strong >= 1 and known >= 0.6 * len(ws)


_FOOTER = re.compile(r"copyright|©|\(c\)|www\.|https?:|\.com\b|\.net\b|\.org\b|all rights|public domain|free-scores|imslp|cpdl", re.I)
_NOISE = re.compile(r"^[\W\d_]+$")  # only digits/punctuation: bar numbers, noteheads read as 0, page numbers


def _is_chord_line(words: list[str]) -> bool:
    words = [w for w in words if w.strip()]
    return bool(words) and sum(bool(_CHORD.match(w)) for w in words) >= max(1, 0.6 * len(words))


def read_text(image) -> list[tuple]:
    """All text lines on the page: (text, [(word, x_left, x_right)], y_centre, height, x_centre, top slope)."""
    # flags are sticky inside RapidOCR (gap reads switch detection off), so always pass them
    r = _get_reader()(image, use_det=True, use_cls=True, use_rec=True, return_word_box=True)
    out = []
    if r.boxes is None:
        return out
    scores = list(r.scores) if r.scores is not None else [1.0] * len(r.txts)
    for box, txt, words, score in zip(r.boxes, r.txts, r.word_results, scores):
        box = np.asarray(box, dtype=float)
        y = float(box[:, 1].mean())
        h = float(box[:, 1].max() - box[:, 1].min())
        ws = []
        for w in words:
            wb = np.asarray(w[2], dtype=float)
            ws.append((str(w[0]), float(wb[:, 0].min()), float(wb[:, 0].max())))
        if score < 0.9 and len(ws) == 1 and len(txt.strip()) <= 6:
            # A short word read with low confidence: often the box clips a letter ("for" -> "or", "lor").
            # Read again with some margin around the box.
            txt2 = _reread(image, box, h)
            if txt2:
                txt, ws = txt2, [(txt2, ws[0][1], ws[0][2])]
        x = float(box[:, 0].mean())
        dx = float(box[1, 0] - box[0, 0])
        slope = float(box[1, 1] - box[0, 1]) / dx if dx > 3 * max(h, 1) else None  # top edge, long boxes only
        out.append((str(txt), ws, y, h, x, slope))
    return out


def _reread(image, box, h: float) -> str | None:
    x0, x1 = int(max(0, box[:, 0].min() - 0.5 * h)), int(min(image.shape[1], box[:, 0].max() + 0.5 * h))
    y0, y1 = int(max(0, box[:, 1].min() - 0.15 * h)), int(min(image.shape[0], box[:, 1].max() + 0.15 * h))
    try:
        r = _get_reader()(image[y0:y1, x0:x1], use_det=False, use_cls=False, use_rec=True)
    except Exception:
        return None
    if not r.txts or r.scores[0] < 0.9:
        return None
    t = re.sub(r"\s*[-–]+\s*$", "-", r.txts[0].strip())
    return t if len(t.split()) == 1 else None


def page_skew(texts) -> float:
    """tan(page rotation) from the top edges of long text boxes (0 for a straight page)."""
    slopes = [t[5] for t in texts if t[5] is not None]
    if len(slopes) < 3:
        return 0.0
    t = float(np.median(slopes))
    return t if abs(t) < 0.1 else 0.0


_NON_LATIN = re.compile(r"[^\u0000-\u024F\u1E00-\u1EFF\u2018-\u201F]")  # Latin, accents, quotes only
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
            if text and _NON_LATIN.search(text):
                text = ""
            if text and not _NOISE.match(text) and not _DYNAMICS.match(text):
                tokens.append(Token(text, pos + w / 2, hyphen_before=pending_hyphen, x0=pos, x1=pos + w))
            pending_hyphen = False
            pos += w
    return tokens


# ---------------------------------------------------------------- assignment


def _lines_for_staff(staff: StaffBox, next_top: float, texts, skew: float = 0.0) -> list[Line]:
    """Lyric lines directly below a staff, top to bottom (= verses).
    On a tilted page (skew = tan(angle)) the staff's bounding box is taller than the staff and text
    heights drift along the line, so heights are measured in the staff's own (tilted) frame."""
    cx = (staff.x0 + staff.x1) / 2
    lean = abs(skew) * (staff.x1 - staff.x0) / 2
    bottom = staff.y1 - lean  # staff bottom at its centre
    lo = bottom + 0.3 * staff.unit
    hi = min(next_top + lean - 0.5 * staff.unit, bottom + 14 * staff.unit)
    cands = []
    for txt, chars, y_raw, h, x_c, _slope in texts:
        y = y_raw - skew * (x_c - cx)
        if not (lo <= y <= hi):
            continue
        xs = [a for _, a, _ in chars] or [0]
        if max(xs) < staff.x0 or min(xs) > staff.x1 + staff.unit:
            continue
        # keep only the characters inside the staff's width (instrument names / bar numbers stick out left)
        chars = [c for c in chars if c[1] >= staff.x0 - 0.5 * staff.unit]
        words = txt.split()
        if _is_chord_line(words) or _is_expression_line(words) or _FOOTER.search(txt):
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
    # Stray fragments (a hairpin or stem read as "e", "d.") are much shorter than real lyric lines:
    # keep lines with at least ~a third of the tokens of the fullest line.
    for ln in lines:
        ln.tokens = [t for t in ln.tokens if t.text]
    most = max((len(ln.tokens) for ln in lines), default=0)
    lines = [ln for ln in lines if ln.tokens and len(ln.tokens) >= max(1 if most <= 2 else 2, 0.35 * most)]
    # lyrics start close below the staff, verses follow each other closely; stop at a big gap
    out: list[Line] = []
    for ln in lines:
        limit = (bottom + 6 * staff.unit) if not out else (out[-1].y + 2.2 * max(ln.height, out[-1].height))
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
    skip = 5.0 * unit  # cost of dropping a syllable
    INF = float("inf")
    # dp[i][j]: best cost using tokens[:i] and notes[:j]
    dp = np.full((m + 1, k + 1), INF)
    choice = np.zeros((m + 1, k + 1), dtype=np.int8)  # 0 skip note, 1 skip token, 2 match
    dp[0, :] = 0
    for i in range(1, m + 1):
        dp[i, 0] = dp[i - 1, 0] + skip
        choice[i, 0] = 1
        t = tokens[i - 1]
        tx = t.x
        for j in range(1, k + 1):
            best, how = dp[i, j - 1], 0
            if dp[i - 1, j] + skip < best:
                best, how = dp[i - 1, j] + skip, 1
            # homr's note positions are rough: distance to the syllable's extent, centre as tie-break
            nx = note_xs[j - 1]
            edge = max(0.0, t.x0 - nx, nx - t.x1) if t.x1 > t.x0 else abs(tx - nx)
            d = edge + 0.3 * abs(tx - nx)
            if d < 6 * unit and dp[i - 1, j - 1] + d < best:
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


_SYLLABLE = re.compile(r"[^\W\d_]+(['’][^\W\d_]+)?[,.;:!?]*-?")
MAX_GAP_READS = 80  # per page; each is a recognition-only call (~10-50 ms)
_gap_reads = 0


def _fill_gaps(ln: Line, note_xs: list[float], unit: float, image, skew: float = 0.0, cx: float = 0.0) -> None:
    """The text detector sometimes misses a short syllable (next to a stem, slur or hairpin). Where a
    note inside the line's span has no syllable nearby, read the empty stretch between the neighbouring
    syllables with the recognizer (homr's note positions are approximate, so the whole gap is read,
    not just the spot under the note)."""
    global _gap_reads
    if not ln.tokens or image is None:
        return
    import cv2

    toks = sorted(ln.tokens, key=lambda t: t.x)
    lo, hi = toks[0].x0 - 3 * unit, toks[-1].x1 + 3 * unit
    h = max(ln.height, 1.6 * unit)
    added: list[Token] = []
    done: set[tuple[int, int]] = set()
    for nx in note_xs:
        if not (lo <= nx <= hi) or _gap_reads >= MAX_GAP_READS:
            continue
        if any(t.x0 - 0.6 * unit <= nx <= t.x1 + 0.6 * unit for t in toks + added):
            continue
        left = max([t.x1 for t in toks + added if t.x1 <= nx] + [nx - 6 * unit])
        right = min([t.x0 for t in toks + added if t.x0 >= nx] + [nx + 6 * unit])
        a, b = int(max(0, left + 2, nx - 6 * unit)), int(min(image.shape[1], right - 2, nx + 6 * unit))
        if b - a < unit or (a, b) in done:
            continue
        done.add((a, b))
        _log("gap", round(nx), a, b) if DEBUG else None
        _gap_reads += 1
        yc = ln.y + skew * (nx - cx)  # back to image coordinates on a tilted page
        y0, y1 = int(max(0, yc - 0.75 * h)), int(min(image.shape[0], yc + 0.75 * h))
        crop = image[y0:y1, a:b]
        # where is the ink? (ignore stems/bar lines: components taller than a letter)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) if crop.ndim == 3 else crop
        n, _lab, stats, _c = cv2.connectedComponentsWithStats((gray < 128).astype(np.uint8), connectivity=8)
        boxes = [st for st in stats[1:] if st[3] < 0.9 * h and st[4] >= 4]
        dashes = [st for st in boxes if st[3] <= max(2, 0.15 * h) and st[2] >= 2.5 * st[3]]
        boxes = [st for st in boxes if not any(st is d for d in dashes)]
        if not boxes:
            continue
        ix0 = min(st[0] for st in boxes)
        ix1 = max(st[0] + st[2] for st in boxes)
        dash_before = any(d[0] + d[2] <= ix0 for d in dashes)
        try:
            r = _get_reader()(crop, use_det=False, use_cls=False, use_rec=True)
            txt, score = (r.txts[0], r.scores[0]) if r.txts else ("", 0.0)
        except Exception:
            continue
        txt = re.sub(r"\s*[-–]+\s*$", "-", (txt or "").strip().lstrip("-–").strip())  # "for -" -> "for-"
        if score < 0.8 or not _SYLLABLE.fullmatch(txt) or _DYNAMICS.match(txt.rstrip("-")) or _NON_LATIN.search(txt):
            continue
        hy = txt.endswith("-")
        txt = txt.rstrip("-").strip()
        if not txt:
            continue
        # the text sits left of a trailing hyphen: estimate its extent from the character count
        w_txt = (ix1 - ix0) * (len(txt) / (len(txt) + 1.5) if hy else 1.0)
        added.append(Token(txt, a + ix0 + w_txt / 2, hyphen_after=hy, hyphen_before=dash_before, x0=a + ix0, x1=a + ix0 + w_txt))
    if added:
        ln.tokens = sorted(ln.tokens + added, key=lambda t: t.x)
        # a gap syllable between two parts of a hyphenated word belongs to that word
        for i, t in enumerate(ln.tokens):
            if t in added and i > 0 and ln.tokens[i - 1].hyphen_after:
                t.hyphen_before = True


def _find_hyphens(ln: Line, image, unit: float, skew: float = 0.0, cx: float = 0.0) -> None:
    """The text detector often drops the lone hyphens between syllables ("mei  -  nes"), which turns one
    word into two. Look at the pixels between neighbouring syllables: a short, thin horizontal stroke at
    mid-letter height is a hyphen. (A long stroke at the baseline is a melisma line: not a hyphen.)"""
    if image is None or len(ln.tokens) < 2:
        return
    import cv2

    h = max(ln.height, 1.2 * unit)

    def ink(x0, x1, yc):
        y0, y1 = int(max(0, yc - 0.7 * h)), int(min(image.shape[0], yc + 0.7 * h))
        crop = image[y0:y1, int(max(0, x0)):int(min(image.shape[1], x1))]
        if crop.size == 0:
            return None, y0
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) if crop.ndim == 3 else crop
        return (gray < 128).astype(np.uint8), y0

    for a, b in zip(ln.tokens, ln.tokens[1:]):
        if a.hyphen_after or b.hyphen_before:
            a.hyphen_after = b.hyphen_before = True
            continue
        x0, x1 = a.x1 + 2, b.x0 - 2
        if x1 - x0 < 0.25 * h:
            continue
        yc = ln.y + skew * ((x0 + x1) / 2 - cx)
        # vertical middle of the letters next to the gap (the skew estimate and box centres are rough)
        mids = []
        for t in (a, b):
            m, y0 = ink(t.x0, t.x1, yc)
            if m is not None and m.any():
                prof = m.sum(axis=1).astype(float)
                mids.append(y0 + float(np.searchsorted(np.cumsum(prof), prof.sum() / 2)))  # median ink row
        if not mids:
            continue
        mid = float(np.mean(mids))
        m, y0 = ink(x0, x1, mid)
        if m is None:
            continue
        n, _lab, stats, cents = cv2.connectedComponentsWithStats(m, connectivity=8)
        for k in range(1, n):
            x, _, w, hh, _area = stats[k]
            cy = cents[k][1] + y0
            if x == 0 or x + w >= m.shape[1]:  # touches a neighbour: part of a letter (or a misplaced box edge)
                continue
            if 0.15 * h <= w <= 1.0 * h and hh <= max(2, 0.15 * h) and w >= 2.5 * hh and abs(cy - mid) <= 0.2 * h:
                a.hyphen_after = b.hyphen_before = True
                break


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
    global _gap_reads
    _gap_reads = 0
    texts = read_text(image)
    skew = page_skew(texts)
    placed = 0
    staff_lines = []
    for i, (si, k, st) in enumerate(staves):
        notes = sorted(per_staff[i], key=lambda n: n[0])
        if not notes:
            continue
        # the next staff below (same system or the next system), for the text band's lower edge
        below = [s.y0 for (_, _, s) in staves if s.y0 > st.y1 + st.unit and s.x0 < st.x1 and s.x1 > st.x0]
        next_top = min(below) if below else float("inf")
        lines = _lines_for_staff(st, next_top, texts, skew)
        staff_lines.append((st, notes, lines))
    # Verse numbers from the height below the staff rather than the order: a verse that only starts
    # later in a line (e.g. verse 2 of a chorale under the last notes) must not become verse 1.
    def bot(st):  # staff bottom at its centre (see _lines_for_staff)
        return st.y1 - abs(skew) * (st.x1 - st.x0) / 2

    firsts = [(ls[0].y - bot(st)) / st.unit for st, _, ls in staff_lines if ls]
    gaps = [(ls[k + 1].y - ls[k].y) / st.unit for st, _, ls in staff_lines for k in range(len(ls) - 1)]
    first_off = float(np.median(firsts)) if firsts else 0.0
    spacing = float(np.median(gaps)) if gaps else 0.0
    for st, notes, lines in staff_lines:
        numbered = []
        for k, ln in enumerate(lines):
            v = k + 1
            if spacing > 0.5:
                v = max(1, int(round(((ln.y - bot(st)) / st.unit - first_off) / spacing)) + 1)
            if numbered and v <= numbered[-1][0]:
                v = numbered[-1][0] + 1
            numbered.append((v, ln))
        for verse, ln in numbered:
            _fill_gaps(ln, [x for x, _ in notes], st.unit, image, skew, (st.x0 + st.x1) / 2)
            _find_hyphens(ln, image, st.unit, skew, (st.x0 + st.x1) / 2)
            match = align(ln.tokens, [x for x, _ in notes], st.unit)
            for t, j in zip(ln.tokens, match):
                if j is not None:
                    _insert_lyric(notes[j][1], verse, t)
                    placed += 1
    return placed


# ---------------------------------------------------------------- entry point


def has_text_rows(image, systems: list[list[StaffBox]]) -> bool:
    """Cheap pre-check (no OCR, a few ms): is there a row of letters below any staff? Letter-sized
    blobs on a common baseline that follow each other closely (as letters in words do; noteheads below
    a staff don't). Pages without one (instrumental music) skip the text detector entirely."""
    import cv2

    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    staves = [st for sys_ in systems for st in sys_]
    for st in staves:
        u = st.unit
        below = [s.y0 for s in staves if s.y0 > st.y1 + u and s.x0 < st.x1 and s.x1 > st.x0]
        y0 = int(max(0, st.y1 + 0.3 * u))
        y1 = int(min(gray.shape[0], min(below + [st.y1 + 10 * u]) - 0.3 * u))
        x0, x1 = int(max(0, st.x0)), int(min(gray.shape[1], st.x1))
        if y1 - y0 < u or x1 - x0 < 10 * u:
            continue
        ink = (gray[y0:y1, x0:x1] < 128).astype(np.uint8)
        _n, _lab, stats, _c = cv2.connectedComponentsWithStats(ink, connectivity=8)
        rows: dict[int, list[tuple[int, int, int]]] = {}
        for x, y, w, h, area in stats[1:]:
            if 0.5 * u <= h <= 3 * u and 0.2 * u <= w <= 3 * u and area >= 0.15 * w * h:
                rows.setdefault(int((y + h) / (0.5 * u)), []).append((int(x), int(w), int(h)))
        for k, row in rows.items():
            cs = sorted(row + rows.get(k + 1, []))  # the baseline may straddle two bins
            pairs = sum(
                1 for (xa, wa, ha), (xb, _wb, hb) in zip(cs, cs[1:])
                # neighbouring letters of x-height (noteheads with ledger lines/chords are taller or spaced)
                if -2 <= xb - (xa + wa) <= 0.5 * u and max(ha, hb) <= 1.6 * u and abs(ha - hb) <= 0.2 * max(ha, hb)
            )
            if pairs >= 5 and cs[-1][0] - cs[0][0] >= 0.25 * (x1 - x0):
                return True
    return False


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
        if not has_text_rows(image, systems):
            _log(f"no text under the staves, skipped in {time.time() - t0:.2f} s")
            return xml_path
        n = add_lyrics(tree.getroot(), image, systems)
        if n:
            tree.write(xml_path, encoding="unicode", xml_declaration=True)
        _log(f"{n} syllables in {time.time() - t0:.1f} s")
    except Exception as e:  # lyrics are a bonus: never fail the page
        _log("skipped:", e)
    return xml_path
