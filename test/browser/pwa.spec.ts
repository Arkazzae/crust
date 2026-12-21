import { readFileSync, writeFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

// These tests let the service worker run. The others block it so their request mocks see every request.
test.use({ serviceWorkers: 'allow' })
// The update test rewrites the built worker, so the tests in this file take turns.
test.describe.configure({ mode: 'serial' })

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
  return () => expect(errors).toEqual([])
}

// The first version takes the page once it has kept every file.
async function controlled(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 30_000 })
}

async function hearOutput(page: Page) {
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
}

// A PNG gives its width and height in the first chunk.
const dimensions = (bytes: Buffer) => `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`

test('the manifest describes an installable app inside the site', async ({ page }) => {
  const check = await open(page)
  const href = await page.locator('link[rel=manifest]').evaluate(link => (link as HTMLLinkElement).href)
  const response = await page.request.get(href)
  expect(response.ok()).toBe(true)
  const manifest = await response.json()
  // Every address resolves inside the directory that serves the page, as on GitHub Pages under /crust/.
  const base = new URL('./', page.url()).href
  for (const key of ['id', 'start_url', 'scope']) expect(new URL(manifest[key], href).href).toBe(base)
  expect(manifest).toMatchObject({ name: 'Crust Studio', short_name: 'Crust', display: 'standalone' })
  expect(manifest.theme_color).toBe(await page.locator('meta[name=theme-color]').getAttribute('content'))
  expect(manifest.icons.map((icon: { sizes: string, purpose: string }) => `${icon.sizes} ${icon.purpose}`))
    .toEqual(['192x192 any', '512x512 any', '512x512 maskable'])
  expect(manifest.screenshots.map((shot: { form_factor: string }) => shot.form_factor)).toEqual(['wide', 'narrow'])
  for (const image of [...manifest.icons, ...manifest.screenshots]) {
    const url = new URL(image.src, href).href
    expect(url.startsWith(base)).toBe(true)
    const file = await page.request.get(url)
    expect(file.ok()).toBe(true)
    expect(file.headers()['content-type']).toMatch(/^image\/png/)
    expect(dimensions(await file.body())).toBe(image.sizes)
  }
  const touch = await page.locator('link[rel=apple-touch-icon]').evaluate(link => (link as HTMLLinkElement).href)
  expect(dimensions(await (await page.request.get(touch)).body())).toBe('180x180')
  check()
})

test('after one visit the Studio and Code open and play offline', async ({ page, context }) => {
  await open(page)
  await controlled(page)
  await context.setOffline(true)
  const check = await open(page)
  await page.locator('#play').click()
  await hearOutput(page)
  await page.locator('#play').click()
  await page.locator('#code-tab').click()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  await expect(page.locator('#editor')).toContainText('note("<')
  await context.setOffline(false)
  check()
})

test('a new version waits for Reload, then takes over', async ({ page }) => {
  const check = await open(page)
  await controlled(page)
  const file = 'dist/sw.js'
  const original = readFileSync(file, 'utf8')
  const version = /const crustVersion = '([0-9a-f]+)'/.exec(original)![1]
  // The same length keeps the preview server's file size right.
  const next = [...version].map(digit => ((parseInt(digit, 16) + 1) % 16).toString(16)).join('')
  try {
    writeFileSync(file, original.replace(version, next))
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(registration => registration!.update()))
    const note = page.locator('#update-note')
    await expect(note).toContainText('A new version of Crust is ready.')
    // Until then the page keeps the version it opened with.
    expect(await page.evaluate(() => caches.keys())).toContain('crust-' + version)
    const reloaded = page.waitForEvent('framenavigated')
    await note.getByRole('button', { name: 'Reload' }).click()
    await reloaded
    await expect(page.locator('#play')).toBeEnabled()
    await expect(note).toBeHidden()
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['crust-' + next])
  } finally {
    writeFileSync(file, original)
  }
  check()
})

test('the gear menu offers to install Crust where the browser can', async ({ page }) => {
  const check = await open(page)
  const item = page.getByRole('button', { name: 'Install Crust…' })
  await expect(item).toBeHidden()
  await page.evaluate(() => {
    const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: () => {
        document.body.dataset.prompted = 'true'
        return Promise.resolve()
      },
    })
    dispatchEvent(offer)
  })
  await page.locator('#settings summary').click()
  await item.click()
  await expect(page.locator('body')).toHaveAttribute('data-prompted', 'true')
  await expect(item).toBeHidden()
  await expect(page.locator('#settings')).not.toHaveAttribute('open')
  check()
})
