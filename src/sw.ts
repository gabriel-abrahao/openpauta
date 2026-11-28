/// <reference lib="webworker" />
/**
 * Service worker (built by vite-plugin-pwa, strategy "injectManifest").
 * - Precaches the app shell (offline), runtime-caches the on-device OCR engine.
 * - Receives files shared from Android's share sheet (Web Share Target, POST ./share-target).
 */
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { addPlugins, cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import type { WorkboxPlugin } from 'workbox-core/types';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { SHARE_CACHE, sharedFileUrl, sharedIndexUrl, type SharedIndex } from './share/protocol';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> };

// autoUpdate: activate new versions right away.
self.skipWaiting();
clientsClaim();

/**
 * Cross-origin isolation (COOP/COEP) so on-device OCR can use several CPU threads
 * (SharedArrayBuffer). GitHub Pages can't send these headers, so the service worker
 * adds them to everything it serves. All app resources are same-origin, so
 * "require-corp" blocks nothing. Takes effect from the second page load.
 */
function withIsolation(res: Response): Response {
  if (res.type === 'opaque' || res.type === 'opaqueredirect' || res.status === 0) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
const isolation: WorkboxPlugin = {
  cachedResponseWillBeUsed: async ({ cachedResponse }) => (cachedResponse ? withIsolation(cachedResponse) : cachedResponse),
  fetchDidSucceed: async ({ response }) => withIsolation(response),
};
addPlugins([isolation]);
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// OCR engine manifest: network first so engine updates are noticed, cached for offline use.
registerRoute(
  ({ url }) => url.pathname.endsWith('/omr/manifest.json'),
  new NetworkFirst({ cacheName: 'smp-omr-manifest', networkTimeoutSeconds: 4 }),
);
// Pyodide, wheels, homr code (versioned URLs omr/v-<hash>/; models are cached by the OCR worker itself).
registerRoute(
  ({ url }) => url.pathname.includes('/omr/') && !url.pathname.includes('/omr/models/') && !url.pathname.endsWith('/manifest.json'),
  new CacheFirst({ cacheName: 'smp-omr-runtime', plugins: [new ExpirationPlugin({ maxEntries: 50 }), isolation] }),
);
// MuseScore file reader (webmscore, ~18 MB), loaded on the first .mscz/.mscx import, then offline.
registerRoute(
  ({ url }) => url.pathname.includes('/mscz/'),
  new CacheFirst({ cacheName: 'smp-mscz', plugins: [new ExpirationPlugin({ maxEntries: 10 }), isolation] }),
);
// onnxruntime-web WASM (15 MB), only needed for OCR.
registerRoute(
  ({ url }) => url.pathname.endsWith('.wasm'),
  new CacheFirst({ cacheName: 'smp-wasm', plugins: [new ExpirationPlugin({ maxEntries: 5 }), isolation] }),
);

// ---- Share target ----
async function receiveShare(request: Request): Promise<Response> {
  const scope = self.registration.scope;
  let id = 'none';
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length) {
      id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const cache = await caches.open(SHARE_CACHE);
      const index: SharedIndex = { id, at: Date.now(), files: [] };
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        await cache.put(
          sharedFileUrl(scope, id, i),
          new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }),
        );
        index.files.push({ name: f.name || `shared-${i + 1}`, type: f.type });
      }
      await cache.put(sharedIndexUrl(scope, id), new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
    }
  } catch {
    id = 'error';
  }
  return Response.redirect(new URL(`./#/?shared=${id}`, scope).href, 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(receiveShare(event.request));
  }
});

// OCR notifications: "Cancel" on the progress one asks the app to stop the job;
// tapping any of them brings the app back to the front.
self.addEventListener('notificationclick', (event) => {
  if (event.action === 'cancel-ocr') {
    event.notification.close();
    event.waitUntil(
      (async () => {
        const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const w of wins) w.postMessage({ type: 'cancel-ocr' });
      })(),
    );
    return;
  }
  // The progress notification stays while the job runs (it is removed when the job ends).
  if ((event.notification.data as { kind?: string } | null)?.kind !== 'ocr-progress') event.notification.close();
  const url = (event.notification.data as { url?: string } | null)?.url ?? self.registration.scope;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((w) => w.url.startsWith(self.registration.scope));
      if (win) return win.focus();
      return self.clients.openWindow(url);
    })(),
  );
});
