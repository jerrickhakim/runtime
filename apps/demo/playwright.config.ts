import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  // The first build fetches esbuild's wasm and each example's packages from esm.sh.
  timeout: 120_000,
  expect: { timeout: 60_000 },
  reporter: 'list',
  use: { baseURL: 'http://localhost:3000' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', testMatch: /(streaming|preview|outbound|terminal|websocket)\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'bun run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
