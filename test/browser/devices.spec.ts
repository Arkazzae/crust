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

test('volume and pan are source edits while mute and solo stay local', async ({ page }) => {
  const check = await open(page)
  // The header fader and the mixer edit the same .gain() call.
  const header = page.locator('.track').filter({ hasText: 'Sub Bass' }).getByRole('slider', { name: 'Sub Bass volume' })
  await header.press('ArrowDown')
  await expect(header).toHaveAttribute('aria-valuetext', '-2.7 dB')
  expect(await download(page)).toBe(demo.replace('.gain(0.77)', '.gain(0.73)'))
  await page.locator('#mixer-toggle').click()
  await expect(page.locator('#devices')).toBeHidden()
  const strip = page.locator('.strip').filter({ has: page.getByRole('button', { name: 'Select Sub Bass' }) })
  await expect(strip.getByRole('slider', { name: 'Sub Bass volume' })).toHaveAttribute('aria-valuetext', '-2.7 dB')
  const pan = strip.getByRole('slider', { name: 'Sub Bass pan' })
  await expect(pan).toHaveAttribute('aria-valuetext', 'C')
  await pan.press('Shift+ArrowLeft')
  await expect(pan).toHaveAttribute('aria-valuetext', '2 L')
  expect(await download(page)).toBe(demo.replace('.gain(0.77).pan(0.5)', '.gain(0.73).pan(0.49)'))

  // A drag auditions and writes one revision on release.
  const box = (await strip.getByRole('slider', { name: 'Sub Bass volume' }).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.55)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8, { steps: 6 })
  await page.mouse.up()
  const dragged = await download(page)
  expect(dragged).not.toBe(demo.replace('.gain(0.77).pan(0.5)', '.gain(0.73).pan(0.49)'))
  await page.locator('#undo').click()
  expect(await download(page)).toBe(demo.replace('.gain(0.77).pan(0.5)', '.gain(0.73).pan(0.49)'))

  // Mute in the mixer shows in the arrangement and never reaches the file.
  await strip.getByRole('button', { name: 'Mute Sub Bass' }).click()
  await expect(page.locator('.track').filter({ hasText: 'Sub Bass' }).getByRole('button', { name: 'Mute Sub Bass' }))
    .toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.lane.quiet')).toHaveCount(1)
  await page.locator('#undo').click()
  await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await expect(strip.getByRole('button', { name: 'Mute Sub Bass' })).toHaveAttribute('aria-pressed', 'true')
  await check()
})

test('Aura writes repeats and size once they change, and Sway moves a band of the sound', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const expression = page.locator('#expression')
  const size = page.getByRole('slider', { name: 'Aura Size' })
  const repeats = page.getByRole('slider', { name: 'Aura Repeats' })
  // The dials show what Strudel plays without the calls.
  await expect(size).toHaveAttribute('aria-valuetext', '2 s')
  await expect(repeats).toHaveAttribute('aria-valuetext', '50%')
  await expect(expression).toHaveText('.delay(0.29).delaytime(0.37).room(0.49)')
  await size.press('End')
  await expect(size).toHaveAttribute('aria-valuetext', '10 s')
  await expect(expression).toHaveText('.delay(0.29).delaytime(0.37).room(0.49).roomsize(10)')
  await expect(page.locator('#preset')).toHaveValue('Custom')
  const power = page.getByRole('button', { name: 'Aura power' })
  await power.click()
  expect(await download(page)).toBe(demo.replace(aura, ''))
  await power.click()
  await expect(expression).toHaveText('.delay(0.29).delaytime(0.37).room(0.49).roomsize(10)')
  await page.locator('#preset').selectOption('Single repeat')
  await expect(expression).toHaveText('.delay(0.5).delaytime(0.3).delayfeedback(0.05).room(0.12)')
  await expect(size).toHaveAttribute('aria-valuetext', '2 s')
  for (let i = 0; i < 4; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)

  await page.getByRole('button', { name: 'Sway power' }).click()
  await expect(expression).toHaveText('.bpf(700).bpq(1.5).bprate(0.5).bpdepth(1.2)')
  await page.locator('#preset').selectOption('Funk wah')
  await page.getByRole('slider', { name: 'Sway Depth' }).press('Home')
  await expect(expression).toHaveText('.bpf(900).bpq(2.5).bprate(4).bpdepth(0)')
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Pause')
  await expect.poll(() => page.locator('#position').textContent()).not.toBe('01.1.1')
  await page.locator('#stop').click()
  await check()
})

test('dials keep clear of each other, also between two open side panels', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.keyboard.press('/')
  await expect(page.locator('#browser')).toBeVisible()
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [device, count] of [['Prism', 3], ['Sway', 4], ['Aura', 5]] as const) {
      await page.locator('#choices').getByRole('button', { name: device, exact: true }).click()
      const dials = page.locator('#readings .dial')
      await expect(dials).toHaveCount(count)
      const boxes = await dials.evaluateAll(all => all.map(dial => dial.getBoundingClientRect()).map(({ left, right }) => ({ left, right })))
      for (let i = 1; i < count; i++) expect(boxes[i].left, `${device} at ${width}`).toBeGreaterThan(boxes[i - 1].right)
    }
  }
  await check()
})
