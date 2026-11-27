# OMR server (PDF / image → MusicXML)

Small local HTTP server wrapping [homr](https://github.com/liebharc/homr) (AGPL-3.0). The app sends PDFs/images to it and stores the returned MusicXML as a "needs review" score.

## Setup (once, ~250 MB incl. models)
```bash
python3 -m venv ~/.venvs/omr && source ~/.venvs/omr/bin/activate
pip install homr onnxruntime       # NVIDIA GPU: pip install homr onnxruntime-gpu
homr --init                        # downloads the 3 ONNX models (~157 MB)
python server.py                   # http://127.0.0.1:8765
```
In the app: Library → ⚙ → OCR server URL → `http://localhost:8765` → Test → Save.

### Using it from a phone
The app is served over HTTPS, so browsers block plain `http://192.168.x.x` calls from it.
Options: run `python server.py --host 0.0.0.0` behind an HTTPS tunnel on your computer
(e.g. `tailscale serve 8765`, then use the `https://<machine>.<tailnet>.ts.net` URL), or import PDFs from
the desktop browser (where `http://localhost` is allowed).

## Multiple pages and titles
- The app sends several pages combined into one score as `<title>.pages.zip` (the original images/PDFs plus
  `pages.json` with the page order); the server reads them in that order and merges them into one MusicXML.
- The song title is read from the first page (homr's title detection with RapidOCR) and returned as `title`.
  Start with `--no-title-detection` to skip it (saves ~1–3 s per score).

## Evaluation (Nov 2026, homr 0.7.1, 2-core CPU, no GPU)
Speed: 10–20 s per page.

| Test page | Pitch accuracy | Pitch + rhythm |
|---|---|---|
| Ode to Joy, 2 staves (clean) | 51 % (merged into 1 staff) | 51 % |
| Ode to Joy (simulated scan) | 100 % | 100 % |
| Bach chorale, 4 staves | 100 % | 99 % |
| Bach chorale (simulated scan) | 100 % | 99 % |
| Schubert lied, voice + piano | 99–100 % | 55 % (triplets) |
| Joplin rag, piano | 100 % | 100 % |

Clean pages were rendered with Verovio from MusicXML ground truth; "simulated scan" adds rotation, blur, noise.
Real scans (Audiveris example pages): a clean 1970s print came out with mostly correct pitches but some rhythm
errors and lost beams; a dense phone photo (Bach Invention 5) had many rhythm/barline errors.
Verdict: good draft for clean prints, needs a review/correction step for real scans.
