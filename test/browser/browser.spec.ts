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

test('the Browser finds tracks, adds instruments and applies effects and presets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const check = await open(page)
  const panel = page.getByRole('complementary', { name: 'Browser' })
  await expect(panel).toBeHidden()

  // Slash opens the Browser at its search field. Typing there never reaches the transport.
  await page.keyboard.press('/')
  const search = panel.getByRole('searchbox', { name: 'Search the Browser' })
  await expect(search).toBeFocused()
  await search.pressSequentially('cloud pad')
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
  await expect(panel.locator('.asset')).toHaveCount(2)
  await expect(panel.getByRole('button', { name: 'Select Cloud Pad' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Add Cloud Pad track' })).toBeVisible()
  await search.fill('zzz')
  await expect(panel.getByText('Nothing matches “zzz”.')).toBeVisible()
  await search.fill('')

  // Safari does not focus a button on a click, so the keyboard chooses here.
  await panel.getByRole('button', { name: 'Select Sub Bass' }).press('Enter')
  await expect(page.locator('#name')).toHaveText('Sub Bass')
  await expect(panel.getByRole('button', { name: 'Select Sub Bass' })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByRole('button', { name: 'Select Sub Bass' })).toBeFocused()

  // An effect opens the device rack even when the mixer holds the lower panel.
  await page.locator('#mixer-toggle').click()
  await expect(page.locator('#devices')).toBeHidden()
  await panel.getByRole('button', { name: 'Show Rust' }).click()
  await expect(page.locator('#devices')).toBeVisible()
  await expect(page.locator('#device')).toHaveText('Rust')
  await expect(panel.getByRole('heading', { name: 'Rust presets' })).toBeVisible()
  await panel.getByRole('button', { name: 'Rust preset Arcade' }).click()
  await expect(panel.getByRole('button', { name: 'Rust preset Arcade' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox', { name: 'Rust preset' })).toHaveValue('Arcade')
  expect(await download(page)).toBe(demo.replace('.distort(0.05).crush(15).postgain(0.84)', '.distort(0.17).crush(6).postgain(0.58)'))

  // Presets follow a device picked in the rack.
  await page.locator('#choices').getByRole('button', { name: 'Aura', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Aura presets' })).toBeVisible()
  await panel.getByRole('button', { name: 'Aura preset Small room' }).click()
  await expect(page.getByRole('combobox', { name: 'Aura preset' })).toHaveValue('Small room')

  await panel.getByRole('button', { name: 'Add Soft Pluck track' }).click()
  await expect(page.locator('#name')).toHaveText('Soft Pluck 2')
  await expect(panel.getByRole('button', { name: 'Select Soft Pluck 2' })).toHaveAttribute('aria-pressed', 'true')
  for (let i = 0; i < 3; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)

  // Both side panels fit on a wide screen. Below that, one replaces the other.
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(panel).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(panel).toBeHidden()
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(panel).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeHidden()
  await check()
})

test('on a small screen the Browser is a drawer that closes after a choice', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const check = await open(page)
  const panel = page.getByRole('complementary', { name: 'Browser' })
  const toggle = page.getByRole('button', { name: 'Browser', exact: true })
  await toggle.click()
  await expect(panel).toBeVisible()
  // The drawer slides in from the right edge.
  await expect.poll(async () => { const box = (await panel.boundingBox())!; return Math.round(box.x + box.width) }).toBe(375)
  await panel.getByRole('button', { name: 'Select Cloud Pad' }).click()
  await expect(panel).toBeHidden()
  await expect(toggle).toBeFocused()
  await expect(page.locator('#name')).toHaveText('Cloud Pad')

  // Escape clears the search first, then closes the drawer.
  await page.keyboard.press('/')
  await expect(panel).toBeVisible()
  await page.keyboard.type('lead')
  await expect(panel.locator('.asset')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(panel.locator('.asset')).not.toHaveCount(1)
  await expect(panel.getByRole('searchbox')).toHaveValue('')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()

  // Opening one drawer closes the other.
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await toggle.click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeHidden()
  await expect(panel).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0)
  await check()
})
