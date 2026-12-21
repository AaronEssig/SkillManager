import { defineConfig } from '@playwright/test'

// End-to-end tests start the built Electron app (run `npm run build` first,
// or use `npm run test:e2e`). On Linux without a display, run them under
// xvfb-run.
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'list' : 'line',
  use: { trace: 'off' }
})
