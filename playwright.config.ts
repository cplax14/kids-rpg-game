import { createServer, type AddressInfo } from 'node:net'
import { defineConfig, devices } from '@playwright/test'

// Vite defaults to port 3000 in this project, falling back to 3001, 3002, etc. if in use
const PORT = process.env.PORT || '3000'
const BASE_URL = `http://localhost:${PORT}`

/** A port nothing holds right now, so the lab tests never open another copy's lab. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

// Set once by the main process: the workers inherit it, so every test reads the same port.
process.env.LAB_PORT ??= String(await freePort())
const LAB_PORT = process.env.LAB_PORT

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['html'], ['list']],
  timeout: 60000,
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: `pnpm run dev -- --port ${PORT}`,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60 * 1000,
    },
    {
      command: `pnpm exec vite --config vite.lab.config.ts --port ${LAB_PORT} --strictPort`,
      url: `http://127.0.0.1:${LAB_PORT}/lab.html`,
      env: { BROWSER: 'none' },
      reuseExistingServer: false,
      timeout: 60 * 1000,
    },
  ],
})
