Each ear-trainer module may add `src/ear/dev/<name>.ts` that sets `window.__ear.<name> = { ... }` for tests
(Vite globs this folder, see ../dev.ts). Files here are only loaded at `#/ear-dev`.
