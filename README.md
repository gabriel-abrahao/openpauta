# OpenPauta

*Free sheet music and choir practice. No accounts, no subscriptions.*

Browser-based sheet music player and choir-practice companion (installable PWA) for phone and desktop.

> Mostly vibe coded with an AI assistant: tested, but not reviewed line by line. See [How this was made](#how-this-was-made-disclaimer).

- **Free. Open source. Offline. No registration. No ads. No frills.**
  Open the page or install it once, and your library, settings and even the OCR engine stay on your device, with nothing to sign up for and nothing to pay.
- **No printer, no problem.**
  Scores are laid out for reading on a phone or tablet, with a cursor that follows the music, page, horizontal or lyrics-only views, zoom, and an optional piano keyboard.
- **No app, no problem.**
  Share a single voice or any set of voices as MusicXML, audio or landscape images sized for a phone, so singers can follow along in whatever they already have.
- **Import partial screenshots, scans, PDFs, or anything at all.**
  Built-in sheet music recognition (OCR) turns images and PDFs, even several pages shared together from Android, into playable scores, either fully offline on your phone or much faster on a computer with the desktop app.
- **Hear each voice.**
  Mute, solo or rename any part, pick your own voice in My Voice mode to hear it highlighted, loop tricky bars with a speed ramp, and get your starting note before you sing.

<table>
  <tr>
    <td align="center"><a href="docs/gifs/play.gif"><img src="docs/gifs/play.gif" width="200" alt="Opening a four-part chorale, playing it with the cursor following, and soloing the alto in the tracks panel"></a><br><sub>Play and follow</sub></td>
    <td align="center"><a href="docs/gifs/myvoice.gif"><img src="docs/gifs/myvoice.gif" width="200" alt="Choosing Alto in My Voice with Mine + faded, so the alto notes are coloured and the others grey, then playing"></a><br><sub>My Voice</sub></td>
    <td align="center"><a href="docs/gifs/lyrics.gif"><img src="docs/gifs/lyrics.gif" width="200" alt="Switching to the lyrics view and playing with the piano keyboard docked; the sung syllable is highlighted"></a><br><sub>Lyrics view</sub></td>
    <td align="center"><a href="docs/gifs/ocr.gif"><img src="docs/gifs/ocr.gif" width="200" alt="Adding two pictures of sheet music, combining them into one score, the OCR progress panel, and the recognized score"></a><br><sub>Import a picture</sub></td>
  </tr>
</table>

**Live:** https://gabriel-abrahao.github.io/openpauta/

## Features
- Local library (IndexedDB): add `.musicxml`, `.xml`, `.mxl` via picker or drag & drop; search; delete
- Collections: group songs into setlists / song books (chips under the library header), select several songs at once, export a collection as a zip of MusicXML and import such zips
- Page or horizontal layout, zoom, show all tracks or a single one
- MIDI playback (built-in SoundFont), cursor that follows playback, tap a note to seek, seek bar
- Track mixer with mute / solo
- Rename tracks (tap a name in the 🎚 track panel); names are kept per score, the file itself is not changed
- Export selected tracks as PNG images sized for a phone held sideways (⚙ → Export images…), with transposition and renamed tracks applied
- Transpose (±12 semitones, key signatures follow), tempo in BPM (¼× to 2× the written tempo), metronome, count-in
- Per-score settings are remembered; works offline once loaded
- Optional: import PDF / PNG / JPG through a local OCR server (`omr-server/`, uses homr); results are marked "needs review"
- Several pages at once: add (or share) several images/PDFs together and they can be combined into one score —
  reorder pages (drag ⋮⋮ or ↑/↓), remove or add pages, set a title; OCR reads them in that order
- Song titles are read from the first page (text above the first staff, homr + RapidOCR), on-device and on the server

Built on [alphaTab](https://alphatab.net) (rendering + synth), Dexie, Vite, vite-plugin-pwa.

## Sharing from Android
Install the app first (Chrome menu → **Install app** / **Add to Home screen**). It then appears in Android's
share sheet as **OpenPauta**: share a screenshot, photo or PDF of sheet music and it is recognized right away
(on-device OCR; the one-time engine download is confirmed first). Shared MusicXML/.mxl files are imported
and opened directly, `.smplib` backups are restored. Works on Android/ChromeOS (Web Share Target); not on iOS.

## Desktop app (Windows, fully offline incl. OCR)
One folder with the player, Python, homr and its models (~250 MB zip). Double-click `OpenPauta.exe`; it
opens the player in an app window and handles PDF/PNG/JPG import locally.

- Download: Actions → "Desktop app (Windows)" → latest run → artifact `OpenPauta-windows`,
  or from Releases once a `v*` tag is pushed.
- Build yourself: see `desktop/build.py` (needs `npm run build`, `pip install homr onnxruntime pyinstaller`, `homr --init`).

## Develop
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build in dist/
```

Tests (headless Chrome via Python Playwright; fixtures in `tests/fixtures/`):
```bash
npm run build && npx vite preview --port 4173 &
APP_URL=http://localhost:4173/ python3 tests/smoke.py          # library, playback, transpose
APP_URL=http://localhost:4173/ python3 tests/share_target.py   # Android share target + on-device OCR
```

## Structure
```
src/importers/   file -> loadable score (one module per format; OMR plugs in here)
src/library/     Dexie DB + library operations
src/player/      music helpers (key names, transposition)
src/ui/          library view, score view (transport, settings sheet, mixer)
```

See `PLAN.md` for the roadmap, including OCR/OMR of PDF/PNG.

### Splitting voices (choir)
Each singer can get a track of their own:
- OCR: two bracketed vocal staves next to a piano are split automatically into "Voice 1", "Voice 2", … (rename them with 🎚).
- Any score: 🎚 → ⑂ next to a track → split its staves into separate tracks, the two voices of a staff
  (stems up / down), or two-note chords into top / bottom notes. "Undo split" in the same list restores the original.

## How this was made (disclaimer)
OpenPauta was mostly **vibe coded**: nearly all of the code, tests and documentation were written by an AI
assistant (Claude, by Anthropic), directed, tried out and reviewed by a human who needed the app for choir practice.
Most features have automated browser tests, but the code has not had a line-by-line human review, so expect
rough edges, report bugs in the issues, and check anything important (especially OCR results) against the original score.

## Thanks
OpenPauta is only a thin layer over excellent free software. Thank you to the people behind:

- **[alphaTab](https://alphatab.net)** – renders the scores, plays them with its built-in synthesizer and drives the cursor.
- **[homr](https://github.com/liebharc/homr)** – the optical music recognition that turns pictures and PDFs into scores, and the datasets it was trained on (DeepScoresV2, OpenScore, GrandStaff, Camera-PrIMuS, PDMX, MuseTrainer).
- **[webmscore](https://github.com/LibreScore/webmscore)** and **[MuseScore](https://musescore.org)** – open MuseScore files right in the browser.
- **[Pyodide](https://pyodide.org)** and **[ONNX Runtime](https://onnxruntime.ai)** – run the OCR engine on the phone, offline.
- **[RapidOCR](https://github.com/RapidAI/RapidOCR)** – reads song titles from the page.
- **[pdf.js](https://mozilla.github.io/pdf.js/)**, **[OpenCV](https://opencv.org)**, **[NumPy](https://numpy.org)**, **[Pillow](https://python-pillow.org)** and **[pypdfium2](https://github.com/pypdfium2-team/pypdfium2)** – image and PDF handling.
- **[Dexie](https://dexie.org)**, **[fflate](https://github.com/101arrowz/fflate)**, **[Workbox](https://developer.chrome.com/docs/workbox)**, **[Vite](https://vitejs.dev)** and **[vite-plugin-pwa](https://vite-pwa-org.netlify.app)** – storage, backups, offline support and the build.
- **[Bravura](https://github.com/steinbergmedia/bravura)** (music font) and the **Sonivox** SoundFont, bundled with alphaTab.
- **[PyInstaller](https://pyinstaller.org)** – packages the Windows desktop app.
- **[OpenScore](https://openscore.cc)**, the **[music21](https://www.music21.org)** corpus, **[Verovio](https://www.verovio.org)** and **[Audiveris](https://github.com/Audiveris/audiveris)** – public-domain scores, renderings and example scans used for testing.

Licenses of all of these: `THIRD_PARTY_NOTICES.md`.

## License
OpenPauta is free software under the **GNU AGPL-3.0-or-later** (see `LICENSE`): you may use,
study, modify and share it; if you distribute it, or run a modified version for others over a network,
you must make your source code available under the same license.

The AGPL is required because the OCR engine [homr](https://github.com/liebharc/homr) (AGPL-3.0) is built in.
Its model weights were partly trained on a dataset licensed for non-commercial use only (Camera-PrIMuS),
so commercial use of the OCR feature is not recommended. Third-party components and their licenses:
`THIRD_PARTY_NOTICES.md`.

## Collections
Songs can be grouped into collections (setlists, song books); a song may be in several, and deleting a collection
never deletes its songs. Under the library header, the chips **All · <collection> (n) · +** filter the list; inside a
collection the songs follow the collection's own order. Use ⋮ on a song for **Add to collection…** (or **Remove from
this collection**), **Select** (or a long press) to pick several songs for adding, zip export or deletion, and ⋮ next to the
selected chip (or a long press on it) to rename, reorder, export or delete the collection. **Export as zip** writes one
MusicXML file per song (`01-Title.musicxml`, …) plus `openpauta-collection.json`; importing a `.zip` with MusicXML files
(from the file picker, drag & drop or the Android share sheet, with or without that manifest) offers to put the songs
in a new collection and skips songs you already have. Collections are part of backups and of the storage-folder mirror.
Format details: [docs/collections.md](docs/collections.md).

<img src="docs/img/collections.png" width="240"> <img src="docs/img/collections-select.png" width="240">

## Piano keyboard
Tap **🎹** in the top bar (library or score). The keyboard docks at the bottom third of the screen and
everything else moves above it; **⤢** switches to a full-screen landscape keyboard (on phones without
orientation lock it is turned sideways), **⤡** docks it again. Keys are labelled C4… (middle C = C4).
**« ‹ › »** shift by an octave / a key; **⚙** sets the number of white keys and the starting note.
While a score plays, keys light up in each track's colour; choose the tracks with the **🎹** buttons in the
track menu (🎚). Transposition is applied. On a computer, keys A W S E D F T G Y H U J K… play from the first C.

## My Voice (choir practice) and lyrics view
Optional and off by default (no prompt). In a score, the **🎤** button in the top bar opens the My Voice sheet:
- choose your voice (any track; **None** turns the mode off and restores the view and mixer as before);
- **Solo me** / **Hide me (karaoke)**, and a balance of *Me / Other voices / Accompaniment*
  (which tracks count as accompaniment is guessed from their names — piano, organ, guitar… — and can be changed);
- display: all staves, only mine, or mine with the others faded; the 🎹 keyboard follows your voice; larger lyrics;
- rehearse: loop bars (with an optional speed ramp 70 % → 100 %), play your starting note or the starting chord;
- share: images of your part, a practice WAV (your voice louder), or the score as `Title (Voice).musicxml`
  — opening that file in the app selects the voice (a link `#/score/<id>?voice=Alto` does the same on one device).

**Lyrics view** (⚙ → View → *Lyrics*, or *📝 Lyrics only* in the My Voice sheet): the lyrics of your voice (or a
chosen track) as large text lines with bar numbers, verse selector, A−/A+ text size; the current syllable is
highlighted during playback and tapping a word plays from there. Lyrics come from the MusicXML (`<lyric>`); scores
without lyrics show "No lyrics in this score yet."

## MuseScore files (.mscz / .mscx)
MuseScore files can be added like MusicXML (file picker, drag & drop, Android share). They are converted
to MusicXML in the browser by [webmscore](https://github.com/LibreScore/webmscore) (MuseScore's engine in
WebAssembly). The converter (~18 MB, ~9 MB compressed) is downloaded only the first time a MuseScore file
is imported, then works offline. The original file is kept ("⋮ → Export original file").
Tested with MuseScore 3 (.mscx 3.02) and MuseScore 4.5/4.6 files from OpenScore Lieder (21 files, notes,
rhythms and lyrics identical to OpenScore's own MusicXML exports). webmscore is based on MuseScore 3.6, so
features that only exist in newer MuseScore versions may be dropped; if a file fails, export MusicXML from
MuseScore instead. `tests/mscz.py` covers import, playback, export, offline use and corrupt files.
