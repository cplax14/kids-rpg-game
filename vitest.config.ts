import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The limit counts real time, and on a busy computer a test gets a small share of the processor:
    // a drawing test that takes half a second alone has taken 14. Only a test that never ends needs it.
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/utils/**', 'src/models/**', 'src/events/**', 'src/systems/**'],
      exclude: ['src/**/*.d.ts'],
    },
  },
})
