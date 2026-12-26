import { defineConfig, devices } from '@playwright/test';

const githubHosted = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';

export default defineConfig({
  testDir: './tests/e2e',
  // Start the four isolated connectivity cases alongside receipt and release.
  // The short cases free workers for shopping while the real retry is pending.
  fullyParallel: false,
  workers: githubHosted ? 6 : 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: 'output/playwright/report' }]]
    : 'line',
  outputDir: 'output/playwright/results',
  use: {
    baseURL: process.env.TEST_BASE_URL || 'http://127.0.0.1:5000',
    ...devices['Pixel 5'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  webServer: {
    command: process.env.E2E_PRODUCTION_BUILD ? 'npm start' : 'npm run dev',
    url: 'http://127.0.0.1:5000/api/ping',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
