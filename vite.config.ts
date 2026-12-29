import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import adonisjs from '@adonisjs/vite/client'

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    adonisjs({ entryPoints: ['inertia/app.tsx'], reload: ['resources/views/**/*.edge'] }),
  ],

  /**
   * Define aliases for importing modules from
   * your frontend code
   */
  resolve: {
    alias: {
      '~/': `${import.meta.dirname}/inertia/`,
      '#theme/': `${import.meta.dirname}/app/theme/`,
      '@generated': `${import.meta.dirname}/.adonisjs/client/`,
    },
  },

  server: {
    /**
     * Served through FlyEnv nginx at https://agento.test. The HMR
     * websocket goes through nginx too (/__vite_hmr -> :24678).
     */
    allowedHosts: ['agento.test'],
    /**
     * Vite serves `app.css` as a stylesheet and as a module from the same
     * URL. A Cloudflare tunnel caches `.css` by URL and mixes the two up,
     * which leaves the page blank, so it must not cache dev files.
     */
    headers: { 'Cloudflare-CDN-Cache-Control': 'no-store' },
    hmr: {
      path: '/__vite_hmr',
      clientPort: 443,
      protocol: 'wss',
    },
    watch: {
      ignored: ['**/storage/**', '**/tmp/**'],
    },
  },
})
