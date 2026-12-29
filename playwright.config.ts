import { defineConfig, devices } from '@playwright/test'

// Vite defaults to port 3000 in this project, falling back to 3001, 3002, etc. if in use.
// The port this copy's game server actually took is read from its output into GAME_PORT.
const BASE_URL = `http://localhost:${process.env.GAME_PORT}`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['html'], ['list']],
  // Browser tests share a busy computer's time, and loading the game can take most of a minute, so each
  // test may take three minutes. Set here once, so no test needs its own mark.
  timeout: 180_000,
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
      // Vite moves past a port already in use, so this copy's game server always starts. Its
      // address is read from the server's own output and kept in GAME_PORT for the tests. Colour
      // codes would sit inside the port number, so NO_COLOR turns them off.
      command: 'pnpm run dev',
      env: { BROWSER: 'none', NO_COLOR: '1' },
      wait: { stdout: /localhost:(?<game_port>\d+)\// },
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
