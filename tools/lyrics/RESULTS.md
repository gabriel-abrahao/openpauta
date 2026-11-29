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

| fixture | voice | GT syll. | syll. recall | precision | on right note | words | verses GT/OCR |
|---|---|---:|---:|---:|---:|---:|---|
| aloha | Solo Voice | 36 | 89% | 94% | 86% | 85% | 2/2 |
| chorale269 | Soprano | 27 | 96% | 100% | 96% | 59% | 2/2 |
| dichterliebe2 | MusicXML Part | 29 | 93% | 100% | 93% | 87% | 1/1 |
| jeanie | Electric Piano | 57 | 98% | 100% | 93% | 96% | 2/2 |
| prayer | Soprano I | 19 | 89% | 94% | 89% | 75% | 1/1 |
| prayer | Soprano II | 19 | 84% | 89% | 79% | 75% | 1/1 |
| prayer | Alto I | 19 | 95% | 95% | 89% | 88% | 1/1 |
| prayer | Alto II | 19 | 89% | 89% | 89% | 69% | 1/1 |
| fixture | syll. recall | precision | on right note | words | homr s | lyrics s |
|---|---:|---:|---:|---:|---:|---:|
| aloha | 89% | 94% | 86% | 85% | (cached) | 4.6 |
| chorale269 | 96% | 100% | 96% | 59% | (cached) | 4.1 |
| dichterliebe2 | 93% | 100% | 93% | 87% | (cached) | 3.4 |
| jeanie | 98% | 100% | 93% | 96% | (cached) | 4.1 |
| prayer | 89% | 92% | 87% | 77% | (cached) | 6.6 |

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
