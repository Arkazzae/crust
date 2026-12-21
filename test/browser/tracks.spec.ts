import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return async () => {
    expect(errors).toEqual([])
    await expect(page.locator('#error')).toBeHidden()
  }
}

async function add(page: Page, name: string) {
  await page.locator('#add-track summary').click()
  await page.getByRole('button', { name: `Add ${name} track` }).click()
}

test('tracks are added from the Arranger and removed from the Inspector as Strudel', async ({ page }) => {
  const check = await open(page)
  await add(page, 'Mono Lead')
  await expect(page.locator('#arrange-status')).toHaveText('Added Mono Lead')
  await expect(page.locator('#count')).toHaveText('06')
  await expect(page.locator('#name')).toHaveText('Mono Lead')
  await expect(page.locator('#add-track summary')).toBeFocused()
  const source = await download(page)
  expect(source.startsWith(demo.replace(/\n\)\n$/, ',\n\n  // Mono Lead\n  note("<'))).toBe(true)
  expect(source.endsWith('.attack(0.022).decay(0.15).sustain(0.25).release(0.24)\n    .gain(0.29).pan(0.5).orbit(5)\n)\n')).toBe(true)

  // A step on the new track writes into its first bar.
  await page.locator('#steps button').first().click()
  await expect(page.locator('#steps button').first()).not.toHaveText('–')

  // The menu stops at eight tracks.
  await add(page, 'Cloud Pad')
  await add(page, 'Cloud Pad')
  await page.locator('#add-track summary').click()
  await expect(page.getByRole('button', { name: 'Add Sub Bass track' })).toBeDisabled()
  await expect(page.locator('#track-limit')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#add-track')).not.toHaveAttribute('open')

  // Solo stays with its track when a track above it leaves.
  await page.getByRole('button', { name: 'Solo Cloud Pad', exact: true }).click()
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await inspector.getByRole('button', { name: 'Remove track' }).click()
  const dialog = page.getByRole('dialog', { name: 'Remove Sub Bass?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('#count')).toHaveText('08')
  await inspector.getByRole('button', { name: 'Remove track' }).click()
  await dialog.getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator('#count')).toHaveText('07')
  await expect(inspector.locator('#inspector-name')).toHaveText('Glass Keys')
  await expect(page.getByRole('button', { name: 'Sub Bass', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Solo Cloud Pad', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Solo Cloud Pad 2' })).toHaveAttribute('aria-pressed', 'false')
  expect(await download(page)).not.toContain('// Sub Bass')

  await page.locator('#undo').click()
  await expect(page.locator('#count')).toHaveText('08')
  await expect(inspector.locator('#inspector-name')).toHaveText('Sub Bass')
  for (let i = 0; i < 4; i++) await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('a project with one track keeps it', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const remove = page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: 'Remove track' })
  for (let count = 5; count > 1; count--) {
    await remove.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    await expect(page.locator('#count')).toHaveText('0' + (count - 1))
  }
  await expect(remove).toBeDisabled()
  await check()
})

test('the add menu opens inside a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const check = await open(page)
  await page.locator('#add-track summary').click()
  const box = (await page.locator('#add-track .menu').boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  await page.getByRole('button', { name: 'Add Pulse Drum track' }).click()
  await expect(page.locator('#count')).toHaveText('06')
  await check()
})
