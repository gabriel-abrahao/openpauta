# Third-party notices

Sheet Music Player is licensed under the **GNU AGPL-3.0-or-later** (see `LICENSE`).
Source code: https://github.com/gabriel-abrahao/sheet-music-playe

It includes or downloads the following components. Each keeps its own license.

## Player (web app)

| Component | License | Source |
|---|---|---|
| alphaTab (score rendering, synthesizer) | MPL-2.0 | https://github.com/CoderLine/alphaTab |
| Bravura music font (bundled with alphaTab) | SIL Open Font License 1.1 | https://github.com/steinbergmedia/bravura |
| Sonivox SoundFont (bundled with alphaTab) | Apache-2.0, © 2004–2006 Sonic Network Inc. | https://github.com/CoderLine/alphaTab |
| Dexie (IndexedDB) | Apache-2.0 | https://github.com/dexie/Dexie.js |
| pdf.js (`pdfjs-dist`, PDF pages for OCR) | Apache-2.0 | https://github.com/mozilla/pdf.js |
| fflate (backup files) | MIT | https://github.com/101arrowz/fflate |
| Workbox (offline support) | MIT | https://github.com/GoogleChrome/workbox |

## MuseScore import

| Component | License | Source |
|---|---|---|
| webmscore (MuseScore's libmscore compiled to WebAssembly; loaded only when a .mscz/.mscx file is imported) | GPL-3.0 (compatible with this project's AGPL-3.0-or-later) | https://github.com/LibreScore/webmscore |
| MuseScore (code inside webmscore, incl. its bundled fonts) | GPL-3.0 (fonts: SIL OFL / GPL with font exception) | https://github.com/musescore/MuseScore |

## OCR (on-device, desktop app and OCR server)

| Component | License | Source |
|---|---|---|
| **homr** (optical music recognition, code and model weights) | **AGPL-3.0** | https://github.com/liebharc/homr |
| onnxruntime / onnxruntime-web | MIT | https://github.com/microsoft/onnxruntime |
| Pyodide (Python in the browser, incl. CPython) | MPL-2.0 (CPython: PSF License) | https://github.com/pyodide/pyodide |
| NumPy | BSD-3-Clause (and bundled permissive licenses) | https://numpy.org |
| OpenCV (`opencv-python`) | Apache-2.0 | https://github.com/opencv/opencv-python |
| Pillow | MIT-CMU | https://github.com/python-pillow/Pillow |
| typing-extensions | PSF-2.0 | https://github.com/python/typing_extensions |
| pypdfium2 (OCR server / desktop app only) | Apache-2.0 / BSD-3-Clause | https://github.com/pypdfium2-team/pypdfium2 |
| RapidOCR (imported by homr; title detection) | Apache-2.0 | https://github.com/RapidAI/RapidOCR |

The segmentation and encoder models are shipped with int8 weights (converted by
`scripts/weight_only_int8.py`); they are otherwise unchanged homr models.

### Training data of the OCR models

As documented by homr (`LICENSE_FAQ.md`, checked October 2026):

- Segmentation model: trained on **DeepScoresV2** — CC BY 4.0
  (Tuggener et al., https://zenodo.org/records/4012193).
- Transformer (encoder/decoder): trained on OpenScore Lieder and StringQuartets (CC0),
  GrandStaff (MIT on Hugging Face), **Camera-PrIMuS (CC BY-NC 4.0 on Hugging Face —
  non-commercial)**, a public-domain subset of PDMX (CC BY 4.0) and the MuseTrainer library
  (public domain).

Whether dataset licenses carry over to trained weights is an open legal question. Because of
the non-commercial PrIMuS data, **commercial use of the OCR feature is not recommended**.

## Desktop app (Windows)

Built with PyInstaller (GPL-2.0-or-later with the bootloader exception, which allows any
license for the packaged program) and includes a Python runtime (PSF License) plus the OCR
components above.

## Test files (`tests/fixtures/`)

Public-domain music. Renders made with Verovio (LGPL-3.0, used only to create the files) from
the music21 corpus (BSD-3-Clause); two example scans from the Audiveris repository
(AGPL-3.0). See `tests/fixtures/README.md`.
