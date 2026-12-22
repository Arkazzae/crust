import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const auraLine = '.delay(0.29).delaytime(0.37).room(0.49)'

async function open(page: Page, device = 'Aura') {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await page.getByRole('button', { name: device, exact: true }).click()
  return () => expect(errors).toEqual([])
}

const strip = (page: Page) => page.locator('#changes')
const stretch = (page: Page, name: string) => strip(page).getByRole('button', { name, exact: true })
const clip = (page: Page, bar: number) => page.getByRole('button', { name: `Cue Glass Keys, bar ${bar}` })
const names = (page: Page) => page.locator('.changes:visible .stretch').evaluateAll(items => items.map(item => item.getAttribute('aria-label')))
/** Give the shown device another preset from a bar on. */
async function change(page: Page, bar: number, preset: string) {
  await clip(page, bar).click()
  await strip(page).getByRole('combobox').selectOption({ label: preset })
}
async function download(page: Page) {
  const saved = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await saved).path(), 'utf8')
}

test('a device plays another preset from the chosen bar, and none in some bars', async ({ page }) => {
  const check = await open(page)
  await expect(stretch(page, 'Bars 1–8, Night tunnel')).toHaveAttribute('aria-pressed', 'true')
  await change(page, 5, 'Wide hall')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Night tunnel', 'Bars 5–8, Wide hall'])
  await change(page, 7, 'Off')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Night tunnel', 'Bars 5–6, Wide hall', 'Bars 7–8, Off'])
  await expect(page.locator('#preset')).toHaveValue(':off')
  expect(await download(page)).toBe(demo.replace(auraLine,
    '.delay("<0.29@4 0.13@2 0@2>").delaytime("<0.37@4 0.56@4>").room("<0.49@4 0.73@2 0@2>")'))

  // The panel shows the sound of the bar on show, wherever it was chosen.
  const echo = page.getByRole('slider', { name: 'Aura Echo' })
  for (const [bar, value, preset] of [[1, '29%', 'Night tunnel'], [6, '13%', 'Wide hall'], [8, '0%', ':off']] as const) {
    await clip(page, bar).click()
    await expect(echo).toHaveAttribute('aria-valuetext', value)
    await expect(page.locator('#preset')).toHaveValue(preset)
  }
  await stretch(page, 'Bars 5–6, Wide hall').click()
  await expect(page.locator('#bar')).toHaveText(/0[56]/)
  // The chosen stretch keeps its colour under the pointer.
  const colour = () => stretch(page, 'Bars 5–6, Wide hall').evaluate(element => getComputedStyle(element).backgroundColor)
  const hovered = await colour()
  await page.mouse.move(0, 0)
  expect(await colour()).toBe(hovered)

  // The preset menu and the dials change this stretch alone.
  await page.locator('#preset').selectOption('Dub echo')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Night tunnel', 'Bars 5–6, Dub echo', 'Bars 7–8, Off'])
  await echo.focus()
  await page.keyboard.press('Shift+ArrowUp')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Night tunnel', 'Bars 5–6, Custom', 'Bars 7–8, Off'])
  expect(await download(page)).toContain('.delay("<0.29@4 0.601@2 0@2>")')

  // Four steps back is where it started.
  for (let i = 0; i < 4; i++) await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await expect(strip(page).getByRole('button', { name: /^Remove/ })).toBeHidden()
  check()
})

test('a change moves by its edge, survives the power button and can be removed', async ({ page }) => {
  const check = await open(page, 'Prism')
  await change(page, 5, 'Underwater')
  const edge = page.getByRole('slider', { name: 'Underwater starts' })
  await expect(edge).toHaveAttribute('aria-valuetext', 'Bar 5')
  const song = (await strip(page).locator('.song').boundingBox())!
  const at = (bar: number) => song.x + song.width * (bar - 1) / 8
  await page.mouse.move(at(5), song.y + song.height / 2)
  await page.mouse.down()
  await page.mouse.move(at(3) + 4, song.y + song.height / 2, { steps: 6 })
  // The project changes on release, not on the way.
  await expect(edge).toHaveAttribute('aria-valuetext', 'Bar 3')
  await expect(stretch(page, 'Bars 5–8, Underwater')).toBeVisible()
  await page.mouse.up()
  await expect.poll(() => names(page)).toEqual(['Bars 1–2, Soft glass', 'Bars 3–8, Underwater'])
  await edge.focus()
  await page.keyboard.press('ArrowRight')
  await expect(edge).toHaveAttribute('aria-valuetext', 'Bar 4')
  await expect(edge).toBeFocused()
  await page.keyboard.press('End')
  await expect.poll(() => names(page)).toEqual(['Bars 1–7, Soft glass', 'Bar 8, Underwater'])
  await page.keyboard.press('Home')
  await expect.poll(() => names(page)).toEqual(['Bar 1, Soft glass', 'Bars 2–8, Underwater'])

  const power = page.getByRole('button', { name: 'Prism power' })
  await power.click()
  await expect.poll(() => names(page)).toEqual(['Bars 1–8, Off'])
  expect(await download(page)).not.toContain('.lpf("')
  await power.click()
  await expect.poll(() => names(page)).toEqual(['Bar 1, Soft glass', 'Bars 2–8, Underwater'])

  await stretch(page, 'Bars 2–8, Underwater').click()
  await page.getByRole('button', { name: 'Remove the change in bars 2–8' }).click()
  await expect.poll(() => names(page)).toEqual(['Bars 1–8, Soft glass'])
  expect(await download(page)).toContain('.lpf(3400).lpq(2.2).hpf(90)')
  check()
})

test('a device that is off can sound in the chorus only, and the same preset again says so', async ({ page }) => {
  const check = await open(page, 'Halo')
  await expect(stretch(page, 'Bars 1–8, Off')).toBeVisible()
  await change(page, 5, 'Jet')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Off', 'Bars 5–8, Jet'])
  await expect(page.getByRole('button', { name: 'Halo power' })).toHaveAttribute('aria-pressed', 'true')
  expect(await download(page)).toContain('.phaser(0.12).phaserdepth("<0@4 0.9@4>").phasercenter(2400)')
  await change(page, 7, 'Jet')
  await expect(page.locator('#error')).toHaveText('Jet already plays from bar 7 on.')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Off', 'Bars 5–8, Jet'])
  // Off where it last sounded takes the device out, as its power button does.
  await page.locator('#preset').selectOption(':off')
  await expect(page.getByRole('button', { name: 'Halo power' })).toHaveAttribute('aria-pressed', 'false')
  expect(await download(page)).toBe(demo)
  check()
})

test('while the project plays the panel follows the sound, and an edit holds its bar', async ({ page }) => {
  const check = await open(page)
  await page.locator('#bpm').fill('200')
  await page.keyboard.press('Enter')
  await change(page, 3, 'Wide hall')
  await clip(page, 1).click()
  const follow = page.getByRole('button', { name: 'Follow' })
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Space')
  const echo = page.getByRole('slider', { name: 'Aura Echo' })
  await expect(echo).toHaveAttribute('aria-valuetext', '29%')
  await expect(page.locator('.stretch.sounding')).toHaveText('Wide hall')
  await expect(echo).toHaveAttribute('aria-valuetext', '13%')
  await echo.focus()
  await page.keyboard.press('Shift+ArrowUp')
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await expect(echo).toHaveAttribute('aria-valuetext', '13%')
  // Playback goes on to the first bar again, and the dial stays with the bars it edits.
  // The position comes first, so a failure tells a clock that stopped from a strip that does not follow it.
  await expect(page.locator('#position')).toHaveText(/^0[12]\./, { timeout: 15_000 })
  await expect(page.locator('.stretch.sounding')).toHaveText('Night tunnel', { timeout: 15_000 })
  await expect(stretch(page, 'Bars 3–8, Custom')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Space')
  await expect(page.locator('.stretch.sounding')).toHaveCount(0)
  expect(await download(page)).toContain('.delay("<0.29@2 0.131@6>")')
  check()
})

test('values for bars written in Code show in Studio, and a longer project goes on with the last one', async ({ page }) => {
  const check = await open(page, 'Prism')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({
    name: 'Bars.strudel', mimeType: 'text/plain',
    buffer: Buffer.from(demo.replace('// Glass Prelude', '// Bars').replace('.lpf(3400)', '.lpf("<3400@6 670@2>")')),
  })
  await expect(page.locator('#title')).toHaveText('Bars')
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()
  await page.getByRole('button', { name: 'Prism', exact: true }).click()
  await expect.poll(() => names(page)).toEqual(['Bars 1–6, Soft glass', 'Bars 7–8, Custom'])
  await page.getByLabel('Project length').selectOption('16')
  await expect.poll(() => names(page)).toEqual(['Bars 1–6, Soft glass', 'Bars 7–16, Custom'])
  expect(await download(page)).toContain('.lpf("<3400@6 670@10>")')
  check()
})

test('the strip fits its panel from phones up', async ({ page }) => {
  const check = await open(page)
  await change(page, 3, 'Wide hall')
  await change(page, 6, 'Off')
  for (const [width, height] of [[320, 640], [390, 844], [661, 700], [768, 1024], [901, 700], [1280, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    const boxes = await page.locator('.scope').evaluate(scope => {
      const inside = scope.getBoundingClientRect()
      return [...scope.querySelectorAll('h3, .presets, .changes, .song, .start-change, .end-change, #device-code')].flatMap(item => {
        const box = item.getBoundingClientRect()
        // The strip takes the place of the code line on a phone.
        if (!box.width) return item.id === 'device-code' && innerWidth <= 660 ? [] : [item.className || item.id]
        return box.left < inside.left || box.right > inside.right + 0.5 || box.top < inside.top || box.bottom > inside.bottom + 0.5 ? [item.className || item.id] : []
      })
    })
    expect(boxes, `${width} × ${height}`).toEqual([])
    expect(await strip(page).locator('.song').evaluate(song => song.clientWidth), `${width} × ${height}`).toBeGreaterThan(130)
  }
  check()
})

test('Nova plays another preset from the chosen bar, with its own sound and modules', async ({ page }) => {
  const check = await open(page, 'Nova')
  const song = page.locator('#nova-changes')
  const part = (name: string) => page.getByRole('button', { name: `Nova ${name} power` })
  await expect(song.locator('.stretch')).toHaveCount(1)
  await page.locator('#nova-preset').selectOption('Hyper saw')
  await clip(page, 5).click()
  // The synth is the sound itself, so it has no Off.
  await expect(song.getByRole('option', { name: 'Off', exact: true })).toHaveCount(0)
  await song.getByRole('combobox').selectOption('Glass FM')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Hyper saw', 'Bars 5–8, Glass FM'])
  await expect(page.locator('#oscillator')).toHaveValue('sine')
  await expect(part('FM')).toHaveAttribute('aria-pressed', 'true')
  await expect(part('Unison')).toBeHidden()
  await expect(page.locator('#nova-expression')).toHaveText('.s("<supersaw@4 sine@4>")')
  await clip(page, 7).click()
  await song.getByRole('combobox').selectOption('Glass FM')
  await expect(page.locator('#error')).toHaveText('Glass FM already plays from bar 7 on.')

  await clip(page, 2).click()
  await expect(page.locator('#oscillator')).toHaveValue('supersaw')
  await expect(page.locator('#nova-preset')).toHaveValue('Hyper saw')
  await expect(part('Unison')).toHaveAttribute('aria-pressed', 'true')
  await expect(part('FM')).toHaveAttribute('aria-pressed', 'false')

  // A module switches off for these bars and plays on in the others.
  await clip(page, 6).click()
  await part('FM').click()
  await expect(part('FM')).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Hyper saw', 'Bars 5–8, Custom'])
  await page.locator('#undo').click()
  await expect.poll(() => names(page)).toEqual(['Bars 1–4, Hyper saw', 'Bars 5–8, Glass FM'])

  await song.getByRole('slider').focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => names(page)).toEqual(['Bars 1–3, Hyper saw', 'Bars 4–8, Glass FM'])
  await song.getByRole('button', { name: /^Remove/ }).click()
  await expect.poll(() => names(page)).toEqual(['Bars 1–8, Hyper saw'])

  // The kick and sampled instruments play one sound, and the strip says why.
  await page.locator('#oscillator').selectOption('piano')
  await expect(song.getByRole('combobox')).toBeDisabled()
  check()
})

test('Nova’s strip and modules fit its panel from phones up', async ({ page }) => {
  const check = await open(page, 'Nova')
  await clip(page, 5).click()
  await page.locator('#nova-changes').getByRole('combobox').selectOption('Velvet pulse')
  for (const [width, height] of [[320, 640], [390, 844], [661, 700], [768, 1024], [901, 700], [1024, 768], [1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    const cut = await page.locator('#synth').evaluate(panel => {
      const inside = panel.getBoundingClientRect()
      const parts = [...panel.querySelectorAll('.presets, .changes, .song, .start-change, .end-change, #modules')]
      return [
        ...parts.filter(item => {
          const box = item.getBoundingClientRect()
          return box.left < inside.left || box.right > inside.right + 0.5 || box.top < inside.top || box.bottom > inside.bottom + 0.5
        }),
        ...[...panel.querySelectorAll('.module')].filter(item => item.scrollHeight > item.clientHeight + 1),
      ].map(item => item.className || item.id)
    })
    expect(cut, `${width} × ${height}`).toEqual([])
  }
  check()
})
