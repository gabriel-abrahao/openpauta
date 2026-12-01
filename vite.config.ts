import { defineConfig } from 'vite';
import { alphaTab } from '@coderline/alphatab-vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base so the same build works on GitHub Pages (/openpauta/)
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
      includeAssets: ['icons/*.png', 'icons/*.svg', 'samples/*'],
      manifest: {
        name: 'OpenPauta',
        short_name: 'OpenPauta',
        description: 'Free sheet music and choir practice. No accounts, no subscriptions.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#F4EFE4',
        theme_color: '#F4EFE4',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android: the installed app appears in the share sheet for scores, PDFs and images.
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [
              {
                name: 'files',
                accept: [
                  'image/*',
                  'application/pdf',
                  'application/vnd.recordare.musicxml+xml',
                  'application/vnd.recordare.musicxml',
                  'application/xml',
                  'text/xml',
                  'application/zip',
                  'application/octet-stream',
                  'application/x-musescore',
                  'application/x-musescore+xml',
                  '.musicxml',
                  '.xml',
                  '.mxl',
                  '.mscz',
                  '.mscx',
                  '.smplib',
                  '.zip',
                  '.pdf',
                  '.png',
                  '.jpg',
                  '.jpeg',
                  '.webp',
                ],
              },
            ],
          },
        },
      },
      // Custom service worker (src/sw.ts): precache + OCR runtime caching + Android share target.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        // App shell, music font and SoundFont are cached so the app works offline.
        globPatterns: ['**/*.{js,mjs,css,html,png,woff2,sf2,musicxml}', 'icons/*.svg'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // On-device OCR assets (~200 MB) are only fetched when OCR is first used (runtime-cached in sw.ts).
        globIgnores: ['omr/**', 'mscz/**'],
      },
    }),
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
