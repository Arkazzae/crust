import { defineConfig } from '@playwright/test'

// Tests on a real browser window, with keys pressed through the X server. They need Linux, a window manager and xdotool,
// so CI runs them on a virtual display. One at a time, because the keys go to the window in front.
export default defineConfig({
  testDir: '.',
  outputDir: '../../.local/test-results-window',
  workers: 1,
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4184 --strictPort --bypass-lock',
    cwd: '../..',
    port: 4184,
  },
})
