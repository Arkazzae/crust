import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const firstBar = '[c4 e4 g4 c5 e5 g4 c5 e5 c4 e4 g4 c5 e5 g4 c5 e5]'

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

test('the Inspector edits the sound, envelope and bar of the selected track as Strudel', async ({ page }) => {
  const check = await open(page)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  const toggle = page.getByRole('button', { name: 'Inspector', exact: true })
  await expect(inspector).toBeHidden()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(inspector.locator('#inspector-name')).toHaveText('Glass Keys')

  // A menu takes Space and Home for itself while it has focus.
  const sound = inspector.getByRole('combobox', { name: 'Glass Keys sound' })
  await expect(sound).toHaveValue('triangle')
  await sound.focus()
  await page.keyboard.press('Space')
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Play')
  await page.keyboard.press('Escape')
  await sound.selectOption('square')
  expect(await download(page)).toBe(demo.replace('.s("triangle")', '.s("square")'))

  const attack = inspector.getByRole('slider', { name: 'Attack' })
  const shape = await inspector.locator('#envelope path').first().getAttribute('d')
  await attack.press('Shift+ArrowUp')
  await expect(attack).toHaveAttribute('aria-valuetext', '4 ms')
  await inspector.getByRole('slider', { name: 'Release' }).press('End')
  await expect(inspector.locator('#envelope path').first()).not.toHaveAttribute('d', shape!)
  const shaped = demo.replace('.s("triangle")', '.s("square")')
    .replace('.attack(0.003).decay(0.14).sustain(0.56).release(0.27)', '.attack(0.004).decay(0.14).sustain(0.56).release(3)')
  expect(await download(page)).toBe(shaped)

  // Bar tools change the focused bar and nothing else.
  await expect(inspector.locator('#inspector-bar')).toHaveText('Bar 01')
  await expect(inspector.locator('#step-count')).toHaveText('16 / 16')
  await inspector.getByRole('button', { name: 'Transpose up a semitone' }).click()
  const raised = '[c#4 f4 g#4 c#5 f5 g#4 c#5 f5 c#4 f4 g#4 c#5 f5 g#4 c#5 f5]'
  expect(await download(page)).toBe(shaped.replace(firstBar, raised))
  await inspector.getByRole('button', { name: 'Shift the bar left a step' }).click()
  await inspector.getByRole('button', { name: 'Reverse' }).click()
  const turned = '[c#4 f5 c#5 g#4 f5 c#5 g#4 f4 c#4 f5 c#5 g#4 f5 c#5 g#4 f4]'
  expect(await download(page)).toBe(shaped.replace(firstBar, turned))
  await expect(inspector.locator('#pattern .on')).toHaveCount(16)

  for (let i = 0; i < 6; i++) await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(sound).toHaveValue('triangle')
  expect(await download(page)).toBe(demo)

  // The bar tools follow the bar shown on the keys.
  await page.getByRole('button', { name: 'Edit the next bar' }).first().click()
  await expect(page.locator('#bar')).toHaveText(/02/)
  await expect(inspector.locator('#inspector-bar')).toHaveText('Bar 02')
  await inspector.getByRole('button', { name: 'Transpose down a semitone' }).click()
  expect(await download(page)).toBe(demo.replace('[c4 d4 a4 d5 f5 a4 d5 f5 c4 d4 a4 d5 f5 a4 d5 f5]',
    '[b3 c#4 g#4 c#5 e5 g#4 c#5 e5 b3 c#4 g#4 c#5 e5 g#4 c#5 e5]'))
  await page.locator('#undo').click()

  // The panel follows the selected track and stays open after a reload.
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await expect(inspector.locator('#inspector-name')).toHaveText('Sub Bass')
  await expect(inspector.getByRole('combobox', { name: 'Sub Bass sound' })).toHaveValue('sine')
  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await expect(inspector).toBeVisible()
  await page.locator('#code-tab').click()
  await expect(inspector).toBeHidden()
  await page.locator('#studio-tab').click()
  await inspector.getByRole('button', { name: 'Hide Inspector' }).click()
  await expect(inspector).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await check()
})

test('on a small screen the Inspector opens as a drawer that Escape or the page behind closes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const check = await open(page)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  const toggle = page.getByRole('button', { name: 'Inspector', exact: true })
  const scrim = page.locator('#scrim')
  await toggle.click()
  await expect(inspector).toBeVisible()
  await expect(scrim).toBeVisible()
  await expect(inspector.getByRole('button', { name: 'Hide Inspector' })).toBeFocused()
  expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(inspector).toBeHidden()
  await expect(scrim).toBeHidden()
  await expect(toggle).toBeFocused()

  await toggle.click()
  await page.mouse.click(360, 400)
  await expect(inspector).toBeHidden()

  // The drawer leaves the transport and the footer in reach.
  await toggle.click()
  const drawer = (await inspector.boundingBox())!
  const header = (await page.locator('body > header').boundingBox())!
  const footer = (await page.locator('body > footer').boundingBox())!
  expect(drawer.y).toBeGreaterThanOrEqual(Math.max(0, header.y + header.height) - 1)
  expect(drawer.y + drawer.height).toBeLessThanOrEqual(footer.y + 1)

  // Show in Code closes the drawer, so the Studio is clear on the way back.
  await inspector.getByRole('button', { name: 'Show in Code' }).click()
  await expect(page.locator('#code')).toBeVisible()
  await page.locator('#code-tab').focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('#code')).toBeVisible()
  await page.locator('#studio-tab').click()
  await expect(inspector).toBeHidden()
  await expect(page.locator('#scrim')).toBeHidden()

  // Escape in Code belongs to Code, even with a drawer left open in Studio.
  await toggle.click()
  await page.locator('#code-tab').click()
  await expect(inspector).toBeHidden()
  // Monaco may still be loading from the visit above, and it takes focus when it arrives.
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#code-tab')).toBeFocused()
  await page.locator('#studio-tab').click()
  await expect(inspector).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(inspector).toBeHidden()

  // An open drawer never covers the page again by itself.
  await toggle.click()
  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await expect(inspector).toBeHidden()
  await check()
})
