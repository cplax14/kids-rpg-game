import { defineConfig, devices } from '@playwright/test'

// Vite defaults to port 3000 in this project, falling back to 3001, 3002, etc. if in use
const PORT = process.env.PORT || '3000'
const BASE_URL = `http://localhost:${PORT}`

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
      // Vite moves past a port already in use, so this copy's lab server always starts. Its
      // address is read from the server's own output and kept in LAB_PORT for the tests. Colour
      // codes would sit inside the port number, so NO_COLOR turns them off.
      command: 'pnpm run lab',
      env: { BROWSER: 'none', NO_COLOR: '1' },
      wait: { stdout: /127\.0\.0\.1:(?<lab_port>\d+)\// },
      timeout: 60 * 1000,
    },
  ],
})
