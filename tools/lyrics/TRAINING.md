# Should we train a model for lyrics OCR?

Short answer: **not now.** The text-reading part is already good on clean pages, and most of the
remaining errors come from somewhere else (homr's note positions and missed notes), which a lyrics model
would not fix. If real-world photos turn out much worse than the fixtures, the one training job worth
doing is a **fine-tune of the existing RapidOCR text recogniser (PP-OCR rec) on rendered lyric lines**.
That is a few GPU-hours and drops into the app without code changes. Training a lyrics-aware OMR model
end to end is a research project, and the gain over what we have would be uncertain.

## What the measurements say (tools/lyrics/RESULTS.md)

| test set | syllable recall | precision | on the right note | whole words |
|---|---:|---:|---:|---:|
| 5 rendered fixtures, 8 voices, 225 syllables | 96% | 99% | 93% | 93% |
| private SATB PDF (200 dpi), 8 voices, 369 syllables | 93% | 96% | n/a | 91% |
| Dichterliebe scan (real, no ground truth) | reads almost all of the voice text correctly, hyphens included | | | |

The errors we have left, grouped by cause:

| cause | share of errors (rough, from the diffs) | would a trained text recogniser fix it? |
|---|---|---|
| homr's note positions out of order or off by 3-4 staff spaces; notes homr missed | ~half | **no**: it's an OMR problem |
| short syllable not detected at all ("o", "de", "und") | ~20% | partly: that's the *detector*, which we would also have to retrain |
| misreads ("for" read as "or"/"lor", an accent invented by a nearby stem as in "Öur") | ~15% | **yes** |
| two words merged when the space is narrow ("throughthe") | ~10% | partly (a recogniser that has seen lyric spacing) |
| hyphen/melisma glyphs | now mostly handled by pixel rules | not needed |

So a perfect text recogniser would add at most ~2-3 points of syllable recall on clean pages. The
bigger gain would be on **phone photos** (blur, perspective, low contrast), where we have no ground truth
yet. **Measure first**: 10-20 photographed pages with hand-made expected syllables (the JSON format
`evaluate.py` already accepts, stored outside the repo like the private SATB sample) will show whether
the recogniser is really the bottleneck there.

## Option A (recommended, if photos show a need): fine-tune PP-OCR recognition on lyric lines

- **What**: the `PP-OCRv6_rec_small` model RapidOCR already uses (also used on-device). Fine-tune it with
  PaddleOCR (Apache-2.0) on crops of lyric lines, export to ONNX, and swap the file in
  `scripts/prepare-omr-assets.py` / the server. Same input/output, so no code changes; the int8
  weight-only conversion we already do still applies.
- **Expected gain**: clean pages, +1-3 points of recall and fewer misreads. Photos, likely more, since
  the base model has never seen lyric syllables between stems, slurs and hyphens, and dictionary-free
  syllables ("Jean-", "-nie") are exactly where generic OCR guesses wrong. To be confirmed on the photo
  set before and after.
- **Optional second step**: fine-tune the **detector** (`PP-OCRv6_det_small`) on the same renders, where
  the label is a box per lyric word. This targets the "short syllable not detected" class. It needs more
  care, because the detector also does title detection.
- **Compute**: the recogniser is small (~20 MB fp32). 100-300k line crops, about 2-6 h on one consumer
  GPU (RTX 3060-4090 class). CPU-only is possible but slow (days). Detector fine-tune: a similar amount.
- **Risk**: low. If it doesn't help, keep the stock model.

## Option B (not recommended now): lyrics-aware end-to-end OMR

Teach homr's transformer (or a new model) to output syllables as tokens next to the notes, which also
fixes the note-attachment errors. Costs: a new vocabulary (characters, or a syllable piece vocabulary)
in a model that today has none, re-training the encoder/decoder on a multi-GPU scale (homr itself was
trained on hundreds of thousands of staff images), and keeping it in sync with upstream homr. The
expected gain on our measurements is the ~half of errors that come from note positions, but that is
better fixed in homr (more precise `imgpos`, or giving the lyrics step the staff-level attention
positions), which also helps everything else. Revisit only if homr adds lyric support upstream: it
would be worth contributing data generation for it there.

## Data: what can legally be used (the app is AGPL-3.0)

Any model we ship ends up inside an AGPL app that people may use commercially. Training data under a
**non-commercial** licence (CC BY-NC*, "research only") would at best leave the weights in a grey zone and
at worst make them unusable for that. **Use only CC0/public domain, CC BY or CC BY-SA sources**, and keep a
manifest of the source + licence of every training file.

| source | lyrics? | licence | use |
|---|---|---|---|
| [OpenScore Lieder Corpus](https://github.com/OpenScore/Lieder) (~1,400 songs, voice + piano, German/French/English) | yes, rich | CC0 | **main source**; multiple verses, real hyphenation |
| [PDMX](https://zenodo.org/records/15571083) (~250k MuseScore scores, has a `has_lyrics` column) | many (pop, hymns, folk; quality varies) | scores PD mark / CC0; dataset CC BY | use the `no_license_conflict` subset, filter `has_lyrics`; beware: PD-marked uploads of *copyrighted songs* exist, so filter to old/traditional titles or treat the lyrics text as untrusted for copyright |
| music21 corpus (Bach chorales, folk songs, etc.; our fixtures) | some | mostly PD works; check per-file headers | small, good for tests |
| Mutopia Project (LilyPond) | some | PD / CC BY / CC BY-SA per piece | ok with attribution |
| CPDL (choral) | yes | **per edition**, the CPDL licence or others, some NC | only editions with a permissive licence; check each |
| IMSLP scans | yes (images only) | PD scores in most countries; some editions are not | real-scan *test* images, not training labels |
| PrIMuS / Camera-PrIMuS, GrandStaff, OLiMPiC, DoReMi | no lyrics | varied (some NC) | not useful for lyrics; skip |

Lyrics text itself: the words in pre-1930 songs are public domain. Modern lyrics in PDMX can be
copyrighted even when the upload is PD-marked, so a filter is a must, or limit to OpenScore + PD.

## Minimal training kit (Option A)

```
tools/lyrics/train/
  collect.py      # list OpenScore Lieder (+ filtered PDMX) files with lyrics -> manifest.csv (source, licence)
  render.py       # each score -> Verovio (and MuseScore CLI for a second engraving style) SVG/PNG pages
                  #   with random fonts (Times-like, Garamond-like, sans), lyric size 3.5-5.5, page widths
  crops.py        # use Verovio's SVG element ids (verse/syl) to get exact boxes of each lyric line/word
                  #   -> crop line images + label text ("Im Wun - der - schö - nen"), keeping hyphens as
                  #   printed, plus detector labels (word boxes) if the detector is trained too
  augment.py      # photo-like degradation: blur, JPEG, perspective warp, shading/vignette, paper texture,
                  #   noise, rotation +-3°, binarisation artefacts; keep stems/slurs/beams that cross the
                  #   lyric band in the crop (that is what confuses the stock model)
  finetune.yml    # PaddleOCR config: start from PP-OCRv6_rec_small, dict = Latin + accents + punctuation,
                  #   lr 1e-4..5e-4, 20-50 epochs, 10% held-out *pieces* (not lines) for validation
  export.sh       # paddle2onnx -> rec.onnx; verify on tools/lyrics/evaluate.py + the photo set
```

Sizes: ~1,400 Lieder × ~3 pages × ~10 lyric lines ≈ 40k lines per engraving style; two styles plus 3-5
augmented copies gives 200-400k crops, plenty for a recogniser fine-tune. Rendering is CPU-bound and
parallel: a few hours on a desktop.

Acceptance test before shipping a new model: no regression on `evaluate.py` (5 fixtures + private
samples), a gain of ≥ 3 points of syllable recall on the photo set, and no change to title detection on
`tests/multi_page.py complex`.
