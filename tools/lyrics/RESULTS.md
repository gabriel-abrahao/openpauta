# Lyrics OCR: measured accuracy

Fixtures: `tests/fixtures/lyrics/` (public-domain excerpts from the music21 corpus, rendered by Verovio at
2100 px page width, i.e. clean "engraved" input; real scans/photos will be worse). Ground truth is the
MusicXML the images were rendered from.

Run (Python with homr 0.7.1, rapidocr, music21; here `/home/claude/omr-venv`):

    F=tests/fixtures/lyrics
    python tools/lyrics/evaluate.py /tmp/lyr $(for n in aloha chorale269 dichterliebe2 jeanie prayer; do printf "$n=$F/$n.png:$F/$n.musicxml "; done) --markdown

The first run caches homr's output + staff geometry in the output dir; later runs only redo the lyrics
step (~25 s for all five). `tools/lyrics/diff.py GT OCR` shows the syllable differences.

Metrics (per voice = ground-truth part with lyrics, paired with the OCR part whose pitches match best):

- **syll. recall / precision**: syllables found in reading order (normalised: lower case, no punctuation).
- **on right note**: of the GT syllables on notes homr also found (pitch-sequence match), the share attached
  to the right note with the right text and verse number.
- **words**: syllables joined into words via MusicXML `syllabic`; share of GT words reproduced exactly
  (needs both the text and the hyphenation right).
- **verses GT/OCR**: number of verses (lyric numbers) present.

Timings on a 2-core Xeon 2.3 GHz container (Python, not Pyodide).

## Checkpoint 1: baseline (lyrics.py as left by the previous session, commit 09153ae)

(Words re-scored with the final word metric, which follows the printed hyphens: the music21 corpus
sometimes has `begin` followed by `begin`/`single`, e.g. "for-got" in *prayer*, and Verovio prints a hyphen
after every `begin`.)

| fixture | voice | GT syll. | syll. recall | precision | on right note | words | verses GT/OCR |
|---|---|---:|---:|---:|---:|---:|---|
| aloha | Solo Voice | 36 | 89% | 94% | 86% | 85% | 2/2 |
| chorale269 | Soprano | 27 | 96% | 100% | 96% | 59% | 2/2 |
| dichterliebe2 | MusicXML Part | 29 | 93% | 100% | 93% | 80% | 1/1 |
| jeanie | Electric Piano | 57 | 98% | 100% | 93% | 98% | 2/2 |
| prayer | Soprano I | 19 | 89% | 94% | 89% | 73% | 1/1 |
| prayer | Soprano II | 19 | 84% | 89% | 79% | 53% | 1/1 |
| prayer | Alto I | 19 | 95% | 95% | 89% | 87% | 1/1 |
| prayer | Alto II | 19 | 89% | 89% | 89% | 67% | 1/1 |
| **all** | 8 voices | 225 | 93% | 96% | 90% | 80% | |
| fixture | syll. recall | precision | on right note | words | homr s | lyrics s |
|---|---:|---:|---:|---:|---:|---:|
| aloha | 89% | 94% | 86% | 85% | (cached) | 4.8 |
| chorale269 | 96% | 100% | 96% | 59% | (cached) | 4.5 |
| dichterliebe2 | 93% | 100% | 93% | 80% | (cached) | 3.5 |
| jeanie | 98% | 100% | 93% | 98% | (cached) | 4.3 |
| prayer | 89% | 92% | 87% | 70% | (cached) | 6.3 |


Remaining differences (from `diff.py`):

```
== aloha
verse 1: GT 19 / OCR 18
   replace  GT ['ka', 'u']  OCR ['kau']
verse 2: GT 17 / OCR 16
   replace  GT ['through', 'the']  OCR ['throughthe']
== chorale269
verse 1: GT 12 / OCR 12
verse 2: GT 15 / OCR 14
   delete   GT ['o']  OCR []
== dichterliebe2
verse 1: GT 29 / OCR 27
   delete   GT ['de']  OCR []
   delete   GT ['und']  OCR []
== jeanie
verse 1: GT 29 / OCR 28
   delete   GT ['where']  OCR []
verse 2: GT 28 / OCR 28
== prayer
verse 1: GT 76 / OCR 74
   insert   GT []  OCR ['óur', 'fa', 'ther', 'hear', 'a', 'tir', 'ed', 'child', 'who', 'has', 'got', 'her', 'prayer', 'and', 'can', 'not', 'find', 'the']
   delete   GT ['ther']  OCR []
   replace  GT ['prayer']  OCR ['一', '一']
   delete   GT ['not']  OCR []
   replace  GT ['for']  OCR ['or']
   replace  GT ['our']  OCR ['öur']
   replace  GT ['for']  OCR ['lor']
   delete   GT ['our', 'fa', 'ther', 'hear', 'a', 'tir', 'ed', 'child', 'who', 'has', 'for', 'got', 'her', 'prayer', 'and', 'can', 'not', 'find', 'the']  OCR []
```

Error classes, biggest first:

1. **Missing hyphens** (words score, not syllables): OCR returns lone hyphens between syllables only
   sometimes, so "mei - nes" becomes two words "mei" "nes". Chorale words 59 %, prayer 69–88 %.
2. **Misread syllables**: "for" -> "or"/"lor", "Our" -> "Óur"/"Öur" (accent from a stem/dynamic above),
   a melisma line read as "一" (CJK) by the gap-filling recogniser.
3. **Missed short syllables**: "o", "de", "und", "where", "not", "ther" (detector misses a short word next
   to a stem; gap filling recovers some).
4. **Merged words**: "throughthe", "kau" (two syllables on two notes read as one token without a space).

Verse counts are all right (2/2 for aloha, chorale, jeanie). The earlier "lyrics missing on most voices in
the second system" problem is not present any more on these fixtures (prayer: all 4 voices 84–95 %
recall, second system included).

## Checkpoint 2: cheap fixes (commit after 2ceea73)

Changes in `src/omr/py/lyrics.py`:

1. **Hyphens from pixels** (`_find_hyphens`): between neighbouring syllables, a short thin horizontal
   stroke at mid-letter height (measured from the ink of the neighbouring letters, not from box centres)
   that does not touch either neighbour is a hyphen. Fixes most word splits.
2. **Re-reading low-confidence short words** (`_reread`): a word read with score < 0.9 is recognised
   again from a crop with margins ("or"/"lor" -> "for").
3. **Gap filling reads the whole gap** between the neighbouring syllables (homr's note x is often 3-4
   staff spaces off), places the new syllable at its ink, accepts "for -" (trailing hyphen after a space),
   recognises a dash in the gap as hyphen-before, and rejects non-Latin readings ("一" for a melisma line).
4. **Alignment cost** uses the distance from the note to the syllable's extent (+0.3 x centre distance) and
   a slightly higher cost for dropping a syllable (5 vs 4 staff spaces), so a syllable is not dropped just
   because homr placed its note a few spaces too far left.

| fixture | voice | GT syll. | syll. recall | precision | on right note | words | verses GT/OCR |
|---|---|---:|---:|---:|---:|---:|---|
| aloha | Solo Voice | 36 | 89% | 94% | 86% | 85% | 2/2 |
| chorale269 | Soprano | 27 | 96% | 100% | 96% | 94% | 2/2 |
| dichterliebe2 | MusicXML Part | 29 | 97% | 100% | 97% | 87% | 1/1 |
| jeanie | Electric Piano | 57 | 100% | 100% | 95% | 100% | 2/2 |
| prayer | Soprano I | 19 | 100% | 100% | 100% | 100% | 1/1 |
| prayer | Soprano II | 19 | 95% | 100% | 84% | 87% | 1/1 |
| prayer | Alto I | 19 | 100% | 100% | 95% | 100% | 1/1 |
| prayer | Alto II | 19 | 95% | 95% | 95% | 80% | 1/1 |
| **all** | 8 voices | 225 | 96% | 99% | 93% | 93% | |
| fixture | syll. recall | precision | on right note | words | homr s | lyrics s |
|---|---:|---:|---:|---:|---:|---:|
| aloha | 89% | 94% | 86% | 85% | (cached) | 4.6 |
| chorale269 | 96% | 100% | 96% | 94% | (cached) | 4.2 |
| dichterliebe2 | 97% | 100% | 97% | 87% | (cached) | 3.5 |
| jeanie | 100% | 100% | 95% | 100% | (cached) | 4.4 |
| prayer | 97% | 99% | 93% | 92% | (cached) | 6.2 |


Remaining differences:

```
== aloha
verse 1: GT 19 / OCR 18
   replace  GT ['ka', 'u']  OCR ['kau']
verse 2: GT 17 / OCR 16
   replace  GT ['through', 'the']  OCR ['throughthe']
== chorale269
verse 1: GT 12 / OCR 12
verse 2: GT 15 / OCR 14
   delete   GT ['o']  OCR []
== dichterliebe2
verse 1: GT 29 / OCR 28
   delete   GT ['de']  OCR []
== jeanie
verse 1: GT 29 / OCR 29
verse 2: GT 28 / OCR 28
== prayer
verse 1: GT 76 / OCR 75
   delete   GT ['not']  OCR []
   replace  GT ['our']  OCR ['öur']
```

Before -> after (all 8 voices, 225 syllables): syllable recall 93% -> 96%, precision 96% -> 99%,
on the right note 90% -> 93%, whole words 80% -> 93%. Lyrics step: 3.5-7 s per page in CPython
(2 cores), almost all of it RapidOCR's full-page text detection; the gap reads/re-reads add < 1 s.

Still open (not cheap):

- Merged words where the space is narrow ("throughthe", "kau"): would need splitting a token across two
  notes using character boxes.
- Accents from nearby symbols ("Öur"): can't be dropped without breaking German umlauts.
- Syllables lost because homr missed/merged the note (dichterliebe "de"? and "und" at the line end).
- Melisma extender lines are not used (a syllable followed by an extender should stay on its first note
  and leave the following notes empty; the DP already leaves them empty).
- These are clean engraved renderings; on phone photos the text detector will miss more and homr's
  note positions get worse. Expect noticeably lower numbers there; the result stays "needs review".

## Private sample (not in the repo)

A 2-page SATB arrangement (PDF rendered at 200 dpi; 4 staves; some voices enter later or sing only
isolated words; all four voices have text in the last systems). Expected syllables were made by hand and
are kept outside the repo; `evaluate.py NAME=IMAGE:EXPECTED.json` scores against such a file and skips
the entry when it is missing. The JSON has no note positions, so "on right note" is not measured.

| sample | voice | expected syll. | syll. recall | precision | words |
|---|---|---:|---:|---:|---:|
| SATB p.1 | S | 80 | 86% | 88% | 86% |
| SATB p.1 | A | 40 | 100% | 100% | 100% |
| SATB p.1 | T | 36 | 89% | 97% | 87% |
| SATB p.1 | B | 32 | 100% | 100% | 100% |
| SATB p.2 | S | 55 | 93% | 98% | 88% |
| SATB p.2 | A | 40 | 100% | 100% | 100% |
| SATB p.2 | T | 53 | 92% | 98% | 88% |
| SATB p.2 | B | 33 | 91% | 97% | 89% |
| **all** | 8 voices | 369 | 93% | 96% | 91% |

Voices that enter later get their lyrics on the right staff. Most soprano losses on p.1 come from one
system where the syllables come out in a scrambled order: homr's note positions there are out of order,
and syllables follow the notes they are attached to. That needs better note positions from homr, not a
lyrics change.

## Checkpoint 3: integration and timing

`lyrics.py` now runs in both OCR paths (server/desktop: `omr-server/server.py` child process;
on-device: `src/omr/py/driver.py` in Pyodide, sharing RapidOCR with title detection). It is on by
default (Library ⚙ → "Read lyrics"; server: `--no-lyrics`, or header `X-Lyrics: 0` per request).
Scores stay "needs review" and get the import note "Lyrics were read by OCR: check …".

Cheap skip: before any OCR, `has_text_rows()` looks for a row of x-height letters that follow each other
closely below some staff (2–10 ms per page). It says "text" for all 5 lyrics fixtures, Lindenbaum and both
Dichterliebe scan pages, and "no text" for Maple Leaf Rag, the Bach chorale without lyrics, chula,
little-tune, piano-intro and two-pages: those pages cost nothing extra.

Overhead per page with lyrics:

| path | page | without | with lyrics | overhead |
|---|---|---:|---:|---:|
| server (CPython, 2-core Xeon) | jeanie | 10.5 s | 15.4 s | +4.9 s |
| server | Maple Leaf Rag (no text) | 18.3 s | 17.3 s | ~0 (skipped) |
| on-device (Pyodide, headless Chrome, same machine, engine warm) | jeanie | 32 s | 41 s | +9 s |
| evaluate.py lyrics step, CPython | 5 fixtures | | | 3.5–7.5 s |

Real scan sanity check (no ground truth): the public-domain Dichterliebe 2-page scan
(`tests/fixtures/multi/`) gives the voice part's text with correct hyphenation (e.g. "Im Wun-der-schönen
Mo-nat Mai, als al-le Knos-pen spran-gen, ..."); a copyright footer that first landed on the piano part is
now filtered (footer/URL words).

## Checkpoint: staff labels + grand staves split for lyrics (branch staff-labels)

`staff_systems.py` now reads staff labels and places the staves of partial systems by label/clef/pitch;
`lyrics.py` uses the two staves of a grand staff as separate text bands. Fresh run (homr re-run) of the
five fixtures: identical numbers to the previous checkpoint (all voices: recall 96%, precision 99%,
on right note 93%, words 93%; per fixture unchanged). Label reading costs 0.03–0.33 s per page
(1–12 recognizer calls, no detector). Partial systems are scored by `tools/partial/evaluate.py`.
