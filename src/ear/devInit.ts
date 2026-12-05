// Evaluated before the dev modules (static import order), so they can rely on window.__ear existing.
declare global { interface Window { __ear: Record<string, unknown> } }
window.__ear = window.__ear ?? {};
export {};
