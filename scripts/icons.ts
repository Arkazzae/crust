import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

// Draw the app icons from the mark with the Chromium the browser tests use: node scripts/icons.ts
// An icon for any use is a rounded tile. A maskable icon and the Apple touch icon fill their square,
// and the mark stays inside the circle a launcher may cut out.
const mark = readFileSync('docs/assets/mark.svg', 'utf8')
const icons = [
  { file: 'icon-192.png', size: 192, mark: 0.58, radius: 0.225 },
  { file: 'icon-512.png', size: 512, mark: 0.58, radius: 0.225 },
  { file: 'icon-maskable-512.png', size: 512, mark: 0.46, radius: 0 },
  { file: 'apple-touch-icon.png', size: 180, mark: 0.56, radius: 0 },
]

mkdirSync('public/icons', { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage()
for (const icon of icons) {
  await page.setViewportSize({ width: icon.size, height: icon.size })
  await page.setContent(`<style>
    html, body { margin: 0; background: transparent }
    div { width: 100vw; height: 100vh; display: grid; place-items: center; background: #28292b; border-radius: ${icon.radius * 100}% }
    svg { width: ${icon.mark * 100}%; height: auto; display: block }
  </style><div>${mark}</div>`)
  await page.screenshot({ path: 'public/icons/' + icon.file, omitBackground: true })
}
await browser.close()
