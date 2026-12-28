/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import { readFileSync } from 'fs';
import { execSync } from 'child_process';

const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
// Major version of the Capacitor runtime this JS is built against. OTA bundles are
// published per major so a bundle never lands on a native shell of another major.
const capacitorMajor = JSON.parse(readFileSync('node_modules/@capacitor/core/package.json', 'utf-8')).version.split('.')[0];
const gitHash = (() => {
  try { return execSync('git rev-parse --short=7 HEAD').toString().trim(); }
  catch { return 'dev'; }
})();

export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      injectRegister: false,
      registerType: 'prompt',
      // Favicon must be precached, or the browser hits the network for it on every launch.
      includeAssets: ['icon.svg'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,woff,ttf,ico}'],
        globIgnores: ['data/**', 'sqlite3/**', 'assets/databases/**', '**/sqlite3-worker1-*', '**/sqlite3-opfs-*', 'support.html', 'privacy.html'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [
          /^\/privacy\.html$/,
          /^\/support(\.html)?\/?$/,
          /^\/\.well-known\//,
          /^\/de\/?$/,
          /^\/(de\/)?word\//,
          /^\/(de\/)?words\//,
          /^\/api\//,
          /^\/sitemap/,
        ],
        runtimeCaching: [
          {
            // /word/* navigations (excluded from navigateFallback above):
            //  - offline DB cached → open the app from the precache, no network at all;
            //  - no DB → network first, i.e. the SSR word page (Pages Function);
            //  - no DB and no network → still open the app (it shows the download prompt).
            // Workbox serializes these functions into sw.js, so they cannot reference
            // anything outside their own body. The cache name/key literals must match
            // WEB_DB_CACHE_NAME / WEB_DB_CACHE_KEY in src/utils/db-paths.ts
            // (asserted by tests/seo-d1.test.ts).
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' &&
              (url.pathname.startsWith('/word/') || url.pathname.startsWith('/de/word/')),
            handler: async ({ request }) => {
              const appShell = () => caches.match('/index.html', { ignoreSearch: true });
              let hasDb = false;
              try {
                if (await caches.has('lexiklar-db-v1')) {
                  const dbCache = await caches.open('lexiklar-db-v1');
                  hasDb = !!(await dbCache.match('/cache/lexiklar.db'));
                }
              } catch {
                // Cache API unavailable — treat as no DB
              }
              if (hasDb) {
                const shell = await appShell();
                if (shell) return shell;
              }
              try {
                return await fetch(request);
              } catch (err) {
                const shell = await appShell();
                if (shell) return shell;
                throw err;
              }
            },
          },
          {
            urlPattern: /\/data\/db-version\.txt$/,
            handler: 'NetworkFirst',
            options: { cacheName: 'lexiklar-db-version' },
          },
          // /data/lexiklar.db — no SW rule needed.
          // Native: DB bundled, fetched directly (SW not active).
          // Web: DB fetched from cdn.lexiklar.app (cross-origin, outside SW scope).
          {
            urlPattern: /\/sqlite3\/sqlite3\.wasm$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'lexiklar-wasm',
              expiration: { maxEntries: 1 },
            },
          },
        ],
      },
      manifest: {
        name: 'Lexiklar',
        short_name: 'Lexiklar',
        description: 'Offline German dictionary with deep grammar support',
        theme_color: '#1a73e8',
        background_color: '#ffffff',
        display: 'standalone',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(`${pkg.version}+${gitHash}`),
    __CAPACITOR_MAJOR__: JSON.stringify(capacitorMajor),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm'],
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
