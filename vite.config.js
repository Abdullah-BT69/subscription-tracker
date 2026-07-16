import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages project site. If this doesn't match the repo name, every asset 404s.
const BASE = '/subscription-tracker/';

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      workbox: {
        navigateFallback: `${BASE}index.html`,
        // The Apps Script API is never cached by the service worker: POSTs aren't
        // cacheable, and a second cache would fight localStorage over staleness.
        navigateFallbackDenylist: [/script\.google\.com/],
        runtimeCaching: [],
      },
      manifest: {
        name: 'Subscription Tracker',
        short_name: 'Subs',
        description: 'Top up before the billing date.',
        start_url: '.',
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0C0E14',
        theme_color: '#0C0E14',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.js'],
    environment: 'node',
  },
});
