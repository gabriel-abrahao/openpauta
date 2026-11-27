# Sheet Music Player — Implementation Plan

**Status (2026-11-27):** phases 1–6 done and deployed; transposition added; phase 7 prototype done (local homr server + app importer). See omr-server/README.md for the evaluation.

Browser-based (PWA) sheet music player for mobile and desktop. Reads MusicXML and plays it back with basic MIDI sound, with a library, display modes, multi-track mute/solo, a follow cursor and speed control. OCR (OMR) of PDF/PNG sheets is planned for later; the architecture must leave room for it.

## Stack

- **Vite + TypeScript**, vanilla or Preact (keep UI framework light)
- **alphaTab** (`@coderline/alphatab`): rendering + built-in synth (alphaSynth, SoundFont), cursor, track mute/solo, playback speed, page/horizontal layouts. Reads MusicXML (and Guitar Pro formats).
  - Fallback if alphaTab rendering of MusicXML proves inadequate: OpenSheetMusicDisplay (OSMD) + custom playback (Tone.js / soundfont-player) + own cursor sync. Roughly 2× the work.
- **Dexie** (IndexedDB) for the local library
- **JSZip** for compressed `.mxl` if not handled natively
- **vite-plugin-pwa** for manifest + offline caching
- Deploy: GitHub Pages (static)

## Architecture

```
src/
  importers/      # file -> MusicXML (string). One module per format.
    musicxml.ts   # .musicxml / .xml
    mxl.ts        # compressed MusicXML (unzip container.xml -> rootfile)
    (later) omr.ts  # PDF/PNG -> MusicXML via backend
  library/        # Dexie DB, CRUD, metadata extraction
  player/         # alphaTab wrapper: load, render, play/pause, cursor, tracks, speed
  ui/             # library view, score view, mixer panel, settings menu
```

**Importer interface (keeps OCR pluggable):**

```ts
interface Importer {
  id: string;
  accepts(file: File): boolean;
  import(file: File): Promise<{ musicXml: string; status: 'ok' | 'needs-review'; warnings?: string[] }>;
}
```

**Library record:**

```ts
interface Score {
  id: string;
  title: string;
  composer?: string;
  tracks: string[];          // part names
  source: Blob;              // original file (MusicXML, mxl, later PDF/PNG)
  sourceType: string;
  musicXml: string;          // derived/canonical
  status: 'ok' | 'needs-review';
  addedAt: number;
  lastOpenedAt?: number;
  prefs?: { layout?: 'page' | 'horizontal'; speed?: number; muted?: number[]; solo?: number[] };
}
```

## Phases

### 1. Scaffold
- Vite + TS project, ESLint/Prettier
- PWA manifest, icons, service worker (offline app shell + SoundFont caching)
- GitHub Pages deploy via Actions
- **Done when:** installable on phone, opens offline

### 2. Library
- Add files: file picker + drag & drop (multiple files)
- Importers for `.musicxml`, `.xml`, `.mxl`
- Extract title/composer/part names from MusicXML
- List, search, delete, open
- **Done when:** files persist across reloads and open in the score view

### 3. Score view & display modes
- Load MusicXML into alphaTab
- Modes: page layout, horizontal (continuous scroll); zoom
- Track display selection: all tracks / single track
- Responsive layout for phone portrait/landscape
- **Done when:** sample scores render correctly in both modes on phone + desktop

### 4. Playback
- SoundFont loading (small GM SoundFont, cached)
- Play/pause, stop, cursor follows playback with auto-scroll
- Tap a bar to seek
- iOS: audio context unlocked on first user gesture
- **Done when:** playback + cursor stay in sync on iOS Safari, Android Chrome, desktop

### 5. Track mixer
- Panel listing tracks with mute / solo toggles (optional volume)
- Persist mixer state per score
- **Done when:** mute/solo behave correctly with multiple solos

### 6. Settings menu & polish
- Menu: speed (50–150%), metronome, count-in
- Remember last layout/speed per score
- Keyboard shortcuts on desktop (space = play/pause)
- **Done when:** feature-complete MVP

### 7. Later: OMR (PDF/PNG → MusicXML)
- Likely needs a backend: Audiveris (Java, most mature) or homr/oemer (Python)
- Upload → job → MusicXML → stored with `status: 'needs-review'`
- Possible LLM-vision fallback/correction pass (less reliable on dense scores)
- Keep the original PDF/PNG as `source` so it can be re-processed as engines improve

## Test material
- A few MusicXML samples: single-staff melody, piano (2 staves), small ensemble (3–5 parts), something with repeats/tempo changes
- Test on: iOS Safari, Android Chrome, desktop Chrome/Firefox

## Notes for the coding session
- Work phase by phase; keep sessions focused.
- Verify alphaTab's current MusicXML / `.mxl` support and API against its docs before starting Phase 3.
- Keep this file updated with decisions and status.
