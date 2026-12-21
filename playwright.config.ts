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
  webServer: {
    // The test server reads dist/ on its own port alongside a local preview.
    command: 'npm run preview -- --host 127.0.0.1 --port 4183 --strictPort --bypass-lock',
    port: 4183,
  },
})
