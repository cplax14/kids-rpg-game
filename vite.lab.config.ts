import { defineConfig } from 'vite'
import { resolve } from 'path'
import { monsterLabApi } from './lab/server/labApi'

/**
 * Monster Lab dev server (npm run lab). Separate from the game's config because
 * this one writes files: it must stay on this computer and never be built.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  plugins: [
    monsterLabApi(__dirname),
    {
      name: 'monster-lab-no-build',
      apply: 'build',
      config() {
        throw new Error('The Monster Lab is a local tool and is never built.')
      },
    },
  ],
  // No VITE_ variables reach the lab page, so Supabase stays switched off here.
  envPrefix: 'MONSTER_LAB_',
  // Its own cache, so the lab and the game can run at the same time.
  cacheDir: 'node_modules/.vite-lab',
  server: {
    host: '127.0.0.1',
    port: 3100,
    open: '/lab.html',
    cors: false,
    watch: { ignored: ['**/lab/drafts/**'] },
  },
})
