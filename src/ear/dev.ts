/**
 * Ear trainer development harness. Open the app at `#/ear-dev` to load every module in src/ear/dev/*.ts, each of which
 * exposes its test hooks on `window.__ear.<name>` (tests wait for `window.__ear.ready`). Not used by the real UI.
 */
declare global { interface Window { __ear: Record<string, unknown> } }
window.__ear = window.__ear ?? {};
const mods = import.meta.glob('./dev/*.ts', { eager: true });
window.__ear.modules = Object.keys(mods);
window.__ear.ready = true;
export {};
