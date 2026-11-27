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
