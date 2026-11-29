"""Builds the lyrics OCR fixtures: public-domain excerpts with lyrics from the music21 corpus,
rendered with Verovio (MusicXML = ground truth, PNG/PDF = OCR input).

Usage: <python with music21 + verovio> make_fixtures.py   (PNG/PDF need playwright + Chrome via python3)
"""
import subprocess
import sys
import warnings
from pathlib import Path

import verovio
from music21 import corpus

warnings.filterwarnings("ignore")
HERE = Path(__file__).parent

# name -> (corpus path, first measure, last measure)
PIECES = {
    "jeanie": ("leadSheet/fosterBrownHair.mxl", 1, 12),  # English, 2 verses, chord symbols above
    "dichterliebe2": ("schumann_robert/dichterliebe_no2.xml", 1, 9),  # German, umlauts, voice + piano
    "prayer": ("beach/prayer_of_a_tired_child.musicxml", 1, 6),  # English, 4 voices + piano (choir)
    "chorale269": ("bach/bwv269", 1, 8),  # German chorale, 4 voices
    "aloha": ("liliuokalani/aloha_oe.mxl", 1, 8),  # Hawaiian, 2 verses, several parts
}

OPTS = {
    "pageWidth": 2100, "pageHeight": 2970, "scale": 40, "adjustPageHeight": True,
    "header": "none", "footer": "none", "breaks": "auto", "lyricSize": 4.5,
}


def clean_lyrics(score):
    """music21 corpora sometimes carry soft hyphens etc. in lyric text."""
    for n in score.recurse().notes:
        for ly in n.lyrics:
            if ly.text:
                ly.text = ly.text.replace("\xad", "").replace("–", "").strip("-") or ly.text


def main():
    svgs = {}
    for name, (path, m0, m1) in PIECES.items():
        s = corpus.parse(path).measures(m0, m1)
        clean_lyrics(s)
        out = HERE / f"{name}.musicxml"
        s.write("musicxml", fp=str(out))
        tk = verovio.toolkit()
        tk.setOptions(OPTS)
        tk.loadFile(str(out))
        svgs[name] = [tk.renderToSVG(1)]
        print(name, "pages:", tk.getPageCount(), "lyric notes:", sum(1 for n in s.recurse().notes if n.lyrics))
    (HERE / "_svgs.py").write_text(repr(svgs))
    subprocess.run([sys.argv[1] if len(sys.argv) > 1 else "python3", str(HERE.parents[2] / "tools" / "lyrics" / "shoot.py"), str(HERE)], check=True)
    (HERE / "_svgs.py").unlink()


if __name__ == "__main__":
    main()
