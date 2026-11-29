# Test fixtures

## `light/` – fast iteration (seconds)
`little-tune.*`: an original 4-bar melody (single treble staff, quarter and half notes), written for these tests.
- `little-tune.musicxml`: ground truth
- `little-tune.png` (1200×201 px) and `little-tune.pdf` (one short page): rendered from the MusicXML with Verovio.

Native homr reads it 100% correctly in ~3 s. Use it to test import, Android sharing and the OCR flow quickly.

## `complex/` – final checks
Rendered with Verovio from public-domain pieces in the music21 corpus (first ~10–12 bars), with ground truth:
- `bach-chorale.{png,pdf}` + `bach-chorale.gt.musicxml`: BWV 66.6, 4 staves (SATB)
- `bach-chorale-scan.jpg`: the same page with simulated scan defects (rotation, blur, noise)
- `schubert-lied.{png,pdf}` + `.gt.musicxml`: "Der Lindenbaum", voice + piano (triplets)
- `joplin-rag.{png,pdf}` + `.gt.musicxml`: "Maple Leaf Rag", piano (dense)

Real scans (no ground truth), from the example data of the Audiveris project
(github.com/Audiveris/audiveris, `data/examples`), public-domain music:
- `chula.png`: clean printed page, flute + guitar
- `Dichterliebe01.pdf`: 2-page scanned PDF, voice + piano (Schumann)

Score OMR output against ground truth with a note-sequence comparison
(e.g. music21: compare per-staff pitch/duration sequences).

## `multi/` – several pages combined into one score
- `two-page-a.{musicxml,png}`: page 1 of an original 8-bar tune, printed title "Two Page Tune", starts on C4 (rising)
- `two-page-b.{musicxml,png}`: page 2 (no title), starts on G5 — so the merged score's first note shows the page order
- `dichterliebe-p1.png`, `dichterliebe-p2.png`: the two pages of `complex/Dichterliebe01.pdf` (200 dpi, grayscale)

Used by `tests/multi_page.py` (combine, reorder, drag, cancel, separate import, share, title detection).

## `staves/` — systems with hidden (empty) staves

Public domain: melody "Ode to Joy" (L. van Beethoven); second voice and piano part written for
these tests (`make_fixtures.py`, music21). Rendered with Verovio using `condense: auto` +
`condenseFirstPage`, i.e. empty staves are hidden like in many published vocal scores
(`render.py` + `_shoot.py`, headless Chrome for PNG/PDF).

| File | What |
|---|---|
| `piano-intro.musicxml/.png/.pdf` | 1 page: system 1 = 4-bar piano intro (voices hidden), then Soprano, Alto + Piano |
| `two-pages.musicxml/.pdf`, `two-pages-p1.png`, `two-pages-p2.png` | 2 pages; page 2 starts with a piano-only interlude |

Used by `tests/staves.py` (part assignment across systems, see `src/omr/py/staff_systems.py`).

## `lyrics/` — scores with lyrics (public domain)

| File | Content |
|---|---|
| `lindenbaum-excerpt.musicxml` | Schubert, *Der Lindenbaum* (Wilhelm Müller), bars 1–24, Voice + Piano, from the music21 corpus (BSD-3-Clause encoding of public-domain music); hyphenation as in the corpus file |
| `ode-to-joy-sung.musicxml` | The Ode to Joy sample with two verses of Schiller's text (public domain) on the melody, hyphenated |

Used by `tests/lyrics.py` (lyrics view) and `tests/my_voice.py`.
## split/ — splitting voices into tracks

Soprano + alto of J. S. Bach, chorale BWV 66.6, measures 1–4 (public domain; pitches taken from the
music21 corpus, BSD-3-Clause), written as MusicXML by `make_fixtures.py`:
- `sa-voices.musicxml`: one staff, soprano = voice 1, alto = voice 2
- `sa-staves.musicxml`: one part with two treble staves
- `sa-chords.musicxml`: soprano + alto as chords on the soprano's rhythm
Used by `tests/split_voices.py`.

## mscz/ — MuseScore import (tests/mscz.py)
From the OpenScore Lieder corpus (https://github.com/OpenScore/Lieder), CC0 1.0:
- `just-for-today.ms4.mscz` (MuseScore 4.6), `just-for-today.ms3.mscx` (same song, MuseScore 3 format 3.02),
  `just-for-today.ref.mxl` (OpenScore's MusicXML export, used as reference) — Jane Bingham Abbott, "Just for Today" (lc6583477)
- `lindenbaum.ms4.mscz` (MuseScore 4.6) + `lindenbaum.ref.mxl` — Schubert, Winterreise D.911 No. 5 "Der Lindenbaum" (lc5016466)

## partial/ — a solo staff before the choir (staff labels, stacked verses)

`shanty.{musicxml,png,pdf}`: "Drunken Sailor", traditional sea shanty (text and tune public domain); the
melody variant and the TTBB setting were written for these tests (same licence as the repository).
Built by `make_fixtures.py` (music21), rendered with Verovio (`condense: auto`, empty staves hidden).
Systems 1–3 show only the "Tenor 2" staff (labelled "Tenor 2", later "T2") with four stacked verses;
systems 4–5 show all four staves labelled T1, T2, B1, B2 (two bracketed pairs, which homr reads as
grand staves). Used by `tests/ocr_partial.py` (on-device) and `tools/partial/evaluate.py` (server path).
