import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './test/browser',
  outputDir: '.local/test-results',
  use: {
    baseURL: 'http://127.0.0.1:4183/',
    viewport: { width: 1440, height: 900 },
    // Request mocks never see what a service worker fetches. The offline tests allow it on their own.
    serviceWorkers: 'block',
  },
  // The other two start and render audio more slowly, so their tests get more time. What they check is the same.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' }, timeout: 120_000, expect: { timeout: 10_000 } },
    { name: 'webkit', use: { browserName: 'webkit' }, timeout: 90_000, expect: { timeout: 10_000 } },
  ],
  webServer: {
    // The test server reads dist/ on its own port alongside a local preview.
    command: 'npm run preview -- --host 127.0.0.1 --port 4183 --strictPort --bypass-lock',
    port: 4183,
  },
})
