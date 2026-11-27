import { registerSW } from 'virtual:pwa-register';

/** Registers the service worker (offline support). Silently skipped where unsupported. */
export function setupPwa(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  try {
    registerSW({ immediate: true, onRegisterError: () => {} });
  } catch {
    /* e.g. sandboxed iframe */
  }
}
