import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { APP } from './src/config/constants';
import { DEFAULT_PALETTE, cssColor } from './src/config/palette';

// Cloudflare Pages serves from '/'. GitHub Pages serves from '/<repo>/': build with
// BASE_PATH=/memory-heist/ there (documented in the deploy guide, M9).
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  // The heist generator worker (src/workers) is an ES module worker.
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Phaser alone is ~1.2 MB minified (~340 kB gzipped); silence the default 500 kB warning.
    chunkSizeWarningLimit: 1600,
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      // We register from src/main.ts via `virtual:pwa-register` to control the reload UX.
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
      manifest: {
        id: base,
        name: APP.name,
        short_name: APP.shortName,
        description: APP.description,
        lang: 'en',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        theme_color: cssColor(DEFAULT_PALETTE.skyTop),
        background_color: cssColor(DEFAULT_PALETTE.ink),
        categories: ['games', 'education'],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache everything: the game must be fully playable offline after first load.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
});
