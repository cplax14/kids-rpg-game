import { defineConfig } from 'vite'
import { resolve } from 'path'

export default defineConfig({
  define: {
    // Vercel names the commit it builds, so an error can be told apart by version
    __GAME_VERSION__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local'),
  },
  // Short lines, so that the line an error names says where in the built game it was thrown
  esbuild: { lineLimit: 1000 },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 3000,
    open: true,
    host: true,  // Listen on all interfaces (0.0.0.0)
    fs: {
      // Vite's own defaults, plus the Monster Lab: its drafts must not be
      // readable from other devices on the network. Use `npm run lab` for it.
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        resolve(__dirname, 'lab/**'),
        resolve(__dirname, 'lab.html'),
      ],
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    // Disable sourcemaps in production (smaller bundle, no code inspection)
    sourcemap: false,
    // Optimize chunk splitting for better caching
    rollupOptions: {
      output: {
        manualChunks: {
          // Phaser is large (~1MB) - separate chunk for better caching
          phaser: ['phaser'],
        },
      },
    },
  },
  // Exclude downloads folder from build (raw source assets)
  publicDir: 'public',
})
