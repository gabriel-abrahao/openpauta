"""Builds the "partial systems" OCR fixture: a solo tenor staff with four stacked verses, then the
four-part choir (TTBB). Systems 1-3 show only the "Tenor 2" staff (Verovio hides the resting staves),
systems 4-5 show all four staves, labelled "T1", "T2", "B1", "B2".

Text: "Drunken Sailor", a traditional sea shanty (public domain). The tune and the four-part setting
were written for this test (released with the repository's code). Written with music21, rendered with
Verovio (condensed: empty staves hidden), PNG + PDF via headless Chrome.

Usage: <python with music21 + verovio> make_fixtures.py [python3 with playwright]
"""
import subprocess
import sys
import warnings
from pathlib import Path

import verovio
from music21 import clef, key, layout, meter, note, stream

warnings.filterwarnings("ignore")
HERE = Path(__file__).parent
NAME = "shanty"

VERSES = [  # 26 syllables each: line (10), line repeated (10), "Ear-ly in the mor-ning" (6)
    "What shall we do with a drun-ken sai-lor",
    "Put him in the long-boat till he's so-ber",
    "Shave his bel-ly with a rus-ty ra-zor",
    "Give him a hair of the dog that bit him",
]
TAIL = "Ear-ly in the mor-ning"
CHORUS = ["Way hay and up she ri-ses"] * 2 + [TAIL]

# (pitch, quarter length); sounding pitch (tenor parts use the treble-8 clef)
SOLO = [
    [("A3", 1), ("A3", 1), ("A3", 1), ("A3", 1)], [("A3", 1), ("D3", 1), ("F3", 1), ("A3", 1)], [("G3", 2), ("E3", 2)],
    [("G3", 1), ("G3", 1), ("G3", 1), ("G3", 1)], [("G3", 1), ("C3", 1), ("E3", 1), ("G3", 1)], [("A3", 2), ("F3", 2)],
    [("A3", 1), ("B3", 1), ("C4", 1), ("D4", 1)], [("E3", 2), ("D3", 2)],
]
CHOIR = {
    "T1": [[("A3", 1)] * 4, [("D4", 1), ("C4", 1), ("A3", 2)], [("G3", 1)] * 4, [("C4", 1), ("B3", 1), ("G3", 2)],
           [("A3", 1), ("B3", 1), ("C4", 1), ("D4", 1)], [("C4", 2), ("A3", 2)]],
    "T2": [[("F3", 1)] * 4, [("A3", 1), ("A3", 1), ("F3", 2)], [("E3", 1)] * 4, [("G3", 1), ("G3", 1), ("E3", 2)],
           [("F3", 1), ("G3", 1), ("A3", 1), ("A3", 1)], [("A3", 2), ("F3", 2)]],
    "B1": [[("D3", 1)] * 4, [("F3", 1), ("E3", 1), ("D3", 2)], [("C3", 1)] * 4, [("E3", 1), ("D3", 1), ("C3", 2)],
           [("D3", 1), ("D3", 1), ("E3", 1), ("F3", 1)], [("E3", 2), ("D3", 2)]],
    "B2": [[("D2", 2), ("A2", 2)], [("D2", 2), ("D2", 2)], [("C2", 2), ("G2", 2)], [("C2", 2), ("C2", 2)],
           [("D2", 2), ("F2", 2)], [("A2", 2), ("D2", 2)]],
}
PARTS = [("T1", "Tenor 1"), ("T2", "Tenor 2"), ("B1", "Bass 1"), ("B2", "Bass 2")]
SOLO_BARS, CHOIR_BARS = len(SOLO), 6
NEW_SYSTEM = {4, 7, 9, 12}  # bars starting a system: 3 + 3 + 2 solo bars, 3 + 3 choir bars


def syllables(text):
    """'drun-ken sai-lor' -> [(drun, begin), (ken, end), ...]"""
    out = []
    for word in text.split():
        parts = word.split("-")
        for i, p in enumerate(parts):
            out.append((p, "single" if len(parts) == 1 else "begin" if i == 0 else "end" if i == len(parts) - 1 else "middle"))
    return out


def build():
    score = stream.Score()
    group = []
    for abbr, full in PARTS:
        part = stream.Part()
        part.partName, part.partAbbreviation = full, abbr
        bars = [None] * SOLO_BARS + CHOIR[abbr]
        if abbr == "T2":
            bars[:SOLO_BARS] = SOLO
        lyrics = {}  # verse -> syllable list for the notes of this part
        if abbr == "T2":
            for v, text in enumerate(VERSES, start=1):
                lyrics[v] = syllables(text) * 1 + syllables(text) + syllables(TAIL)
        if abbr in ("T1", "B1"):
            lyrics[1] = [None] * 0 + [s for line in CHORUS for s in syllables(line)]
        k = 0
        for i, notes in enumerate(bars, start=1):
            m = stream.Measure(number=i)
            if i == 1:
                m.append(layout.SystemLayout(isNew=True))
                m.append(clef.Treble8vbClef() if abbr[0] == "T" else clef.BassClef())
                m.append(key.KeySignature(0))
                m.append(meter.TimeSignature("4/4"))
            elif i in NEW_SYSTEM:
                m.append(layout.SystemLayout(isNew=True))
            if notes is None:
                r = note.Rest(quarterLength=4)
                r.fullMeasure = "always"  # <rest measure="yes">: Verovio hides such staves (condense)
                m.append(r)
            else:
                for pitch, ql in notes:
                    n = note.Note(pitch, quarterLength=ql)
                    for v, syl in lyrics.items():
                        # the choir's lyrics start at bar 9; the solo's run through bars 1-8
                        idx = k if abbr == "T2" else k
                        if abbr == "T2" and i > SOLO_BARS:
                            continue
                        if idx < len(syl):
                            n.addLyric(syl[idx][0], lyricNumber=v)
                            n.lyrics[-1].syllabic = syl[idx][1]
                    m.append(n)
                    if not (abbr == "T2" and i > SOLO_BARS):
                        k += 1
            part.append(m)
        score.insert(0, part)
        group.append(part)
    # two brackets (tenors, basses), as usual for TTBB; Verovio's "auto" condense needs groups to hide staves
    score.insert(0, layout.StaffGroup(group[:2], symbol="bracket", barTogether=True))
    score.insert(0, layout.StaffGroup(group[2:], symbol="bracket", barTogether=True))
    return score


OPTS = {
    "pageWidth": 2100, "pageHeight": 2970, "scale": 40, "breaks": "encoded", "condense": "auto",
    "condenseFirstPage": True, "systemDivider": "none", "adjustPageHeight": True, "header": "none",
    "footer": "none", "lyricSize": 4.5,
}


def main():
    s = build()
    out = HERE / f"{NAME}.musicxml"
    s.write("musicxml", fp=str(out))
    tk = verovio.toolkit()
    tk.setOptions(OPTS)
    tk.loadFile(str(out))
    print(NAME, "pages:", tk.getPageCount())
    (HERE / "_svgs.py").write_text(repr({NAME: [tk.renderToSVG(1)]}))
    py = sys.argv[1] if len(sys.argv) > 1 else "python3"
    subprocess.run([py, str(HERE.parents[2] / "tools" / "lyrics" / "shoot.py"), str(HERE)], check=True)
    (HERE / "_svgs.py").unlink()


if __name__ == "__main__":
    main()
