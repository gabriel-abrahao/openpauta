"""
Builds the hidden-staves fixtures (public domain): two voices + piano where some systems show
only the piano ("hide empty staves"). Melody: Beethoven, "Ode to Joy" (public domain); piano
part and second voice written for this test. Run with a Python that has music21 + verovio,
then render SVG -> PNG/PDF with tests/fixtures/staves/render.py (needs playwright).

  piano-intro.musicxml / .png / .pdf : 1 page; system 1 = 4-bar piano intro (voices hidden),
                                       systems 2-3 = voices + piano
  two-pages.musicxml / -p1.png / -p2.png / .pdf : 2 pages; page 2 starts with a 4-bar
                                       piano interlude (voices hidden), then voices + piano
"""
from music21 import clef, instrument, key, layout, meter, note, chord, stream, tempo, metadata

MEL = "E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4. D4e D4h | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4. C4e C4h"
ALT = "C4 C4 D4 E4 | E4 D4 C4 B3 | A3 A3 B3 C4 | C4. B3e B3h | C4 C4 D4 E4 | E4 D4 C4 B3 | A3 A3 B3 C4 | B3. G3e G3h"
CHORDS = ["C", "G", "Am", "G", "C", "G", "Am", "C"]
TRIADS = {"C": ("E4", "G4", "C5"), "G": ("D4", "G4", "B4"), "Am": ("E4", "A4", "C5"), "F": ("F4", "A4", "C5")}
BASS = {"C": "C3", "G": "G2", "Am": "A2", "F": "F2"}
INTRO = ["C", "F", "G", "C"]


def tokens(seq):
    for bar in seq.split("|"):
        out = []
        for t in bar.split():
            p, rest = t[:2], t[2:]
            ql = {"": 1.0, ".": 1.5, "e": 0.5, "h": 2.0}[rest]
            out.append(note.Note(p, quarterLength=ql))
        yield out


def build(n_sections):
    """n_sections: list of 'intro' / 'verse' blocks."""
    parts = {name: stream.Part(id=name) for name in ("S", "A", "RH", "LH")}
    parts["S"].insert(0, instrument.Soprano()); parts["S"].partName = "Soprano"
    parts["A"].insert(0, instrument.Alto()); parts["A"].partName = "Alto"
    measures = {k: [] for k in parts}
    for section in n_sections:
        if section == "intro":
            for c in INTRO:
                measures["S"].append([note.Rest(quarterLength=4)])
                measures["A"].append([note.Rest(quarterLength=4)])
                measures["RH"].append([chord.Chord(TRIADS[c], quarterLength=1) for _ in range(4)])
                measures["LH"].append([note.Note(BASS[c], quarterLength=2), note.Note(BASS[c], quarterLength=2)])
        else:
            for s, a, c in zip(tokens(MEL), tokens(ALT), CHORDS):
                measures["S"].append(s)
                measures["A"].append(a)
                measures["RH"].append([chord.Chord(TRIADS[c], quarterLength=2), chord.Chord(TRIADS[c], quarterLength=2)])
                measures["LH"].append([note.Note(BASS[c], quarterLength=4)])
    score = stream.Score()
    score.insert(0, metadata.Metadata(title="Ode to Joy (test)", composer="L. van Beethoven"))
    piano = layout.StaffGroup([], name="Piano", symbol="brace", barTogether=True)
    for k in ("S", "A", "RH", "LH"):
        p = parts[k]
        for i, notes in enumerate(measures[k], start=1):
            m = stream.Measure(number=i)
            if i == 1:
                m.insert(0, clef.BassClef() if k == "LH" else clef.TrebleClef())
                m.insert(0, key.Key("C"))
                m.insert(0, meter.TimeSignature("4/4"))
                if k == "S":
                    m.insert(0, tempo.MetronomeMark(number=100))
            if i > 1 and (i - 1) % 4 == 0:  # 4 measures per system; page 2 starts at the interlude
                m.insert(0, layout.PageLayout(isNew=True) if i == 13 else layout.SystemLayout(isNew=True))
            for n in notes:
                m.append(n)
            p.append(m)
        score.insert(0, p)
    score.insert(0, layout.StaffGroup([parts["S"], parts["A"]], name="Voices", symbol="bracket", barTogether=False))
    score.insert(0, layout.StaffGroup([parts["RH"], parts["LH"]], name="Piano", symbol="brace", barTogether=True))
    return score


if __name__ == "__main__":
    import sys
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    build(["intro", "verse"]).write("musicxml", fp=f"{out}/piano-intro.musicxml")
    build(["intro", "verse", "intro", "verse"]).write("musicxml", fp=f"{out}/two-pages.musicxml")
