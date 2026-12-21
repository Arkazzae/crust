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

test('Nova picks the oscillator and switches modules on and off as plain calls', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const oscillator = page.getByRole('combobox', { name: 'Nova oscillator' })
  await expect(oscillator).toHaveValue('triangle')
  await expect(page.getByRole('button', { name: 'Nova Unison power' })).toHaveCount(0)
  await oscillator.selectOption('supersaw')
  await expect(page.locator('#nova-expression')).toHaveText('.s("supersaw")')

  const unison = page.getByRole('button', { name: 'Nova Unison power' })
  await expect(unison).toHaveAttribute('aria-pressed', 'false')
  await unison.click()
  await expect(unison).toHaveAttribute('aria-pressed', 'true')
  const voices = page.getByRole('slider', { name: 'Nova Unison Voices' })
  await voices.press('ArrowUp')
  await expect(voices).toHaveAttribute('aria-valuetext', '6')
  const withUnison = demo.replace('.s("triangle")', '.s("supersaw")')
    .replace('.postgain(0.83),', '.postgain(0.83)\n    .unison(6).detune(0.18).spread(0.6),')
  expect(await download(page)).toBe(withUnison)

  // Off removes the calls. On brings back the values from before.
  await unison.click()
  await expect(voices).toBeDisabled()
  await unison.click()
  expect(await download(page)).toBe(withUnison)

  for (let i = 0; i < 5; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await expect(oscillator).toHaveValue('triangle')
  await check()
})

test('a Nova preset brings Prism’s cutoff to a track without one, and effects write their calls', async ({ page }) => {
  const check = await open(page)
  await page.keyboard.press('/')
  await page.getByRole('button', { name: 'Add Mono Lead track' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Nova preset' })
  await preset.selectOption('Wobble')
  await expect(preset).toHaveValue('Wobble')
  let text = await download(page)
  expect(text).toContain('.lpenv(1.5).lpattack(0.002).lpdecay(0.2).lprate(3).lpdepth(0.7).lpf(3400)')
  await expect(page.getByRole('button', { name: 'Prism power' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Press', exact: true }).click()
  await page.getByRole('combobox', { name: 'Press preset' }).selectOption('Punch')
  text = await download(page)
  expect(text).toContain('.compressor(-20).compressorRatio(6).compressorRelease(0.08)')
  const threshold = page.getByRole('slider', { name: 'Press Threshold' })
  await threshold.press('ArrowDown')
  await expect(threshold).toHaveAttribute('aria-valuetext', '-21.2 dB')
  expect(await download(page)).toContain('.compressor(-21.2)')

  await page.locator('#undo').click()
  await page.locator('#undo').click()
  await page.locator('#undo').click()
  expect(await download(page)).not.toContain('.lpenv(')
  await check()
})
