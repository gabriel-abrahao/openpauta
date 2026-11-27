# Sheet Music Player

Browser-based sheet music player (installable PWA) for phone and desktop.

**Live:** https://gabriel-abrahao.github.io/sheet-music-playe/

## Features
- Local library (IndexedDB): add `.musicxml`, `.xml`, `.mxl` via picker or drag & drop; search; delete
- Page or horizontal layout, zoom, show all tracks or a single one
- MIDI playback (built-in SoundFont), cursor that follows playback, tap a note to seek, seek bar
- Track mixer with mute / solo
- Transpose (±12 semitones, key signatures follow), speed 50–150 %, metronome, count-in
- Per-score settings are remembered; works offline once loaded
- Optional: import PDF / PNG / JPG through a local OCR server (`omr-server/`, uses homr); results are marked "needs review"

Built on [alphaTab](https://alphatab.net) (rendering + synth), Dexie, Vite, vite-plugin-pwa.

## Develop
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build in dist/
```

Smoke test (headless Chrome via Python Playwright):
```bash
npm run build && npx vite preview --port 4173 &
python3 tests/smoke.py
```

## Structure
```
src/importers/   file -> loadable score (one module per format; OMR plugs in here)
src/library/     Dexie DB + library operations
src/player/      music helpers (key names, transposition)
src/ui/          library view, score view (transport, settings sheet, mixer)
```

See `PLAN.md` for the roadmap, including OCR/OMR of PDF/PNG.
