"""
Make the split-voices test files from J.S. Bach, chorale BWV 66.6 (public domain; music21 corpus):
soprano + alto of the first 4 measures, written by hand as MusicXML so the voice/staff layout is exact.

  sa-voices.musicxml  one treble staff, soprano = voice 1 (stems up), alto = voice 2 (stems down)
  sa-staves.musicxml  one part with two treble staves (soprano staff 1, alto staff 2)
  sa-chords.musicxml  one staff, soprano+alto as chords on the soprano's rhythm (unisons as single notes)

Run with: /home/claude/omr-venv/bin/python tests/fixtures/split/make_fixtures.py
"""
from pathlib import Path
from music21 import corpus

OUT = Path(__file__).parent
DIV = 4  # divisions per quarter
TYPES = {16: ("whole", 0), 12: ("half", 1), 8: ("half", 0), 6: ("quarter", 1), 4: ("quarter", 0), 3: ("eighth", 1), 2: ("eighth", 0), 1: ("16th", 0)}

s = corpus.parse("bach/bwv66.6")
sop, alt = s.parts[0], s.parts[1]


def notes(part, m_from=1, m_to=4):
    out = []  # per measure: list of (onset, dur, step, alter, octave) ; rests as step None
    for m in part.measures(m_from, m_to).getElementsByClass("Measure"):
        ms = []
        for n in m.notesAndRests:
            on, d = int(n.offset * DIV), int(n.quarterLength * DIV)
            if n.isRest:
                ms.append((on, d, None, 0, 0))
            else:
                p = n.pitch
                ms.append((on, d, p.step, int(p.alter), p.octave))
        out.append(ms)
    return out


S, A = notes(sop), notes(alt)
KEY = 3  # A major (BWV 66.6 is in F# minor: 3 sharps)


def note_xml(n, voice, staff=None, chord=False):
    on, d, step, alter, octv = n
    t, dot = TYPES[d]
    x = "<note>" + ("<chord/>" if chord else "")
    if step is None:
        x += "<rest/>"
    else:
        x += f"<pitch><step>{step}</step>" + (f"<alter>{alter}</alter>" if alter else "") + f"<octave>{octv}</octave></pitch>"
    x += f"<duration>{d}</duration><voice>{voice}</voice><type>{t}</type>" + ("<dot/>" if dot else "")
    if staff:
        x += f"<staff>{staff}</staff>"
    return x + "</note>"


def measure_len(ms):
    return sum(n[1] for n in ms)


def attrs(staves=1):
    clefs = "".join(f'<clef number="{i}"><sign>G</sign><line>2</line></clef>' for i in range(1, staves + 1)) if staves > 1 else "<clef><sign>G</sign><line>2</line></clef>"
    st = f"<staves>{staves}</staves>" if staves > 1 else ""
    return f"<attributes><divisions>{DIV}</divisions><key><fifths>{KEY}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>{st}{clefs}</attributes>"


def score(name, measures):
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>{name}</work-title></work>
<identification><creator type="composer">J. S. Bach</creator></identification>
<part-list><score-part id="P1"><part-name>Soprano/Alto</part-name><midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>53</midi-program></midi-instrument></score-part></part-list>
<part id="P1">{"".join(measures)}</part></score-partwise>
"""


# Pickup: BWV 66.6 starts with a quarter pickup (measure 0) — music21 measures(1,4) gives full bars; keep them.
def build_voices():
    out = []
    for i, (ms, ma) in enumerate(zip(S, A)):
        body = attrs() if i == 0 else ""
        body += "".join(note_xml(n, 1) for n in ms)
        body += f"<backup><duration>{measure_len(ms)}</duration></backup>"
        body += "".join(note_xml(n, 2) for n in ma)
        out.append(f'<measure number="{i + 1}">{body}</measure>')
    return score("Chorale (SA, two voices on one staff)", out)


def build_staves():
    out = []
    for i, (ms, ma) in enumerate(zip(S, A)):
        body = attrs(2) if i == 0 else ""
        body += "".join(note_xml(n, 1, 1) for n in ms)
        body += f"<backup><duration>{measure_len(ms)}</duration></backup>"
        body += "".join(note_xml(n, 5, 2) for n in ma)
        out.append(f'<measure number="{i + 1}">{body}</measure>')
    return score("Chorale (SA, two staves)", out)


def build_chords():
    out = []
    for i, (ms, ma) in enumerate(zip(S, A)):
        body = attrs() if i == 0 else ""
        alto_at = {}
        for n in ma:
            for t in range(n[0], n[0] + n[1]):
                alto_at[t] = n
        for n in ms:
            body += note_xml(n, 1)
            a = alto_at.get(n[0])
            if n[2] is not None and a is not None and a[2] is not None and (a[2], a[3], a[4]) != (n[2], n[3], n[4]):
                body += note_xml((n[0], n[1], a[2], a[3], a[4]), 1, chord=True)
        out.append(f'<measure number="{i + 1}">{body}</measure>')
    return score("Chorale (SA as chords)", out)


(OUT / "sa-voices.musicxml").write_text(build_voices())
(OUT / "sa-staves.musicxml").write_text(build_staves())
(OUT / "sa-chords.musicxml").write_text(build_chords())
print("soprano m1:", S[0])
print("alto m1:", A[0])
