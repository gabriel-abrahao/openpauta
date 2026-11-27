import { defineConfig } from 'vite';
import { alphaTab } from '@coderline/alphatab-vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base so the same build works on GitHub Pages (/sheet-music-playe/)
// and on any other static host or sub-path.
export default defineConfig({
  base: './',
  plugins: [
    // Copies Bravura font + SoundFont into the build and wires up alphaTab's
    // web workers / audio worklets.
    alphaTab(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered manually in src/pwa.ts
      includeAssets: ['icons/*.png', 'samples/*'],
      manifest: {
        name: 'Sheet Music Player',
        short_name: 'Sheets',
        description: 'Play MusicXML sheet music in the browser',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f6f3ea',
        theme_color: '#1f2a44',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell, music font and SoundFont are cached so the app works offline.
        globPatterns: ['**/*.{js,mjs,css,html,png,woff2,sf2,musicxml}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // On-device OCR assets (~200 MB) are only fetched when OCR is first used.
        globIgnores: ['omr/**'],
        runtimeCaching: [
          {
            // Pyodide, wheels, onnxruntime-web, homr code. (Models are cached by the OCR worker itself.)
            urlPattern: ({ url }) => url.pathname.includes('/omr/') && !url.pathname.includes('/omr/models/'),
            handler: 'CacheFirst',
            options: { cacheName: 'smp-omr-runtime', expiration: { maxEntries: 50 } },
          },
          {
            // onnxruntime-web WASM (15 MB), only needed for OCR
            urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'smp-wasm', expiration: { maxEntries: 5 } },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
