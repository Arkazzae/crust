import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const aura = '\n    .delay(0.29).delaytime(0.37).room(0.49)'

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

test('presets, dials and power switches write ordinary Strudel and undo exactly', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Aura preset' })
  await expect(preset).toHaveValue('Night tunnel')
  await preset.selectOption('Wide hall')
  await expect(page.locator('#expression')).toHaveText('.delay(0.13).delaytime(0.56).room(0.73)')
  expect(await download(page)).toBe(demo.replace(aura, '\n    .delay(0.13).delaytime(0.56).room(0.73)'))

  // One dial step changes one argument and marks the preset as custom.
  const space = page.getByRole('slider', { name: 'Aura Space' })
  await space.press('ArrowUp')
  await expect(space).toHaveAttribute('aria-valuetext', '75%')
  await expect(preset).toHaveValue('Custom')
  await space.press('Shift+ArrowDown')
  await expect(space).toHaveAttribute('aria-valuetext', '74%')
  for (let i = 0; i < 3; i++) await page.locator('#undo').click()
  await expect(preset).toHaveValue('Night tunnel')
  expect(await download(page)).toBe(demo)

  // Bits move one whole step at a time.
  await page.getByRole('button', { name: 'Rust', exact: true }).click()
  const bits = page.getByRole('slider', { name: 'Rust Bits' })
  await bits.press('ArrowDown')
  await expect(bits).toHaveAttribute('aria-valuetext', '12 bit')
  expect(await download(page)).toBe(demo.replace('.crush(13)', '.crush(12)'))
  await page.locator('#undo').click()

  // Off removes the line and keeps the values for the next switch on.
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  await preset.selectOption('Tape echo')
  const power = page.getByRole('button', { name: 'Aura power' })
  await power.click()
  await expect(power).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#expression')).toHaveText('Off')
  await expect(space).toHaveAttribute('aria-disabled', 'true')
  expect(await download(page)).toBe(demo.replace(aura, ''))
  await power.click()
  await expect(preset).toHaveValue('Tape echo')
  // The calls come back at the end of the track. Strudel applies effects in a fixed order.
  expect(await download(page)).toBe(demo.replace(aura, '')
    .replace('.postgain(0.83),', '.postgain(0.83)\n    .delay(0.42).delaytime(0.235).room(0.19),'))
  for (let i = 0; i < 3; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await check()
})

test('Orbit adds vibrato on its own line and Code reveals the chosen control', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Orbit', exact: true }).click()
  const rate = page.getByRole('slider', { name: 'Orbit Rate' })
  await expect(rate).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: 'Orbit power' }).click()
  await expect(page.locator('#expression')).toHaveText('.vib(2).vibmod(0.13).release(0.27)')
  const text = demo.replace('.postgain(0.83),', '.postgain(0.83)\n    .vib(2).vibmod(0.13),')
  expect(await download(page)).toBe(text)
  await rate.press('End')
  await expect(rate).toHaveAttribute('aria-valuetext', '12 Hz')
  await page.locator('#device-code').click()
  await expect(page.locator('#code')).toBeVisible()
  // Monaco selects the argument. The status bar shows where the selection ends.
  const tuned = text.replace('.vib(2)', '.vib(12)')
  const offset = tuned.indexOf('.vib(12)') + 7
  const before = tuned.slice(0, offset)
  await expect(page.locator('#caret')).toHaveText(
    `Ln ${before.split('\n').length}, Col ${offset - before.lastIndexOf('\n')}`)
  await page.locator('#studio-tab').click()
  await page.locator('#undo').click()
  await expect(page.getByRole('button', { name: 'Orbit power' })).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#undo').click()
  await expect(page.getByRole('button', { name: 'Orbit power' })).toHaveAttribute('aria-pressed', 'false')
  expect(await download(page)).toBe(demo)
  await check()
})

test('undo shows the device that changed', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Rust', exact: true }).click()
  await page.getByRole('slider', { name: 'Rust Drive' }).press('ArrowUp')
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.getByRole('button', { name: 'Prism', exact: true }).click()
  await page.locator('#undo').click()
  await expect(page.locator('#name')).toHaveText('Glass Keys')
  await expect(page.getByRole('button', { name: 'Rust', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#device')).toHaveText('Rust')
  await check()
})
