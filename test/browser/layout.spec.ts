import { test, expect, type Locator, type Page } from '@playwright/test'
import { openDense, perMinute } from './dense.ts'

const box = async (locator: Locator) => (await locator.boundingBox())!
const panels = ['Devices', 'Piano roll', 'Mixer'] as const

async function show(page: Page, panel: (typeof panels)[number]) {
  const toggle = page.locator('footer').getByRole('button', { name: panel, exact: true })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  return page.locator({ Devices: '#devices', 'Piano roll': '#roll', Mixer: '#mixer' }[panel])
}

for (const [width, height] of [[1440, 900], [1280, 720], [1100, 640]]) {
  test(`changing the lower panel moves nothing else at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const check = await openDense(page)
    const places = []
    for (const panel of panels) {
      const { y, height: tall } = await box(await show(page, panel))
      places.push([y, tall, (await box(page.locator('#keyboard'))).y, (await box(page.locator('#arrangement'))).height, (await box(page.locator('footer'))).y])
      expect(await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])).toEqual([0, 0])
    }
    expect(places[1]).toEqual(places[0])
    expect(places[2]).toEqual(places[0])

    // Every track can be reached. In a low window the rows scroll under the ruler, whole headers and all.
    const last = page.getByRole('button', { name: 'Sub', exact: true })
    await last.click()
    await expect(page.locator('#name')).toHaveText('Sub')
    const row = await box(page.locator('.track').last())
    const view = await box(page.locator('#arrangement'))
    expect(row.y + row.height).toBeLessThanOrEqual(view.y + view.height + 1)
    expect(row.height).toBeGreaterThanOrEqual(35)
    expect((await box(page.locator('#ruler'))).y).toBeCloseTo(view.y, 0)
    check()
  })
}

test('a dragged height holds for every lower panel', async ({ page }) => {
  const check = await openDense(page)
  const edge = page.getByRole('separator', { name: 'Resize the lower panel' })
  const before = (await box(await show(page, 'Devices'))).height
  await edge.press('ArrowUp')
  await edge.press('ArrowUp')
  for (const panel of panels) expect((await box(await show(page, panel))).height).toBeCloseTo(before + 32, 0)
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.reload()
  // The panel shows once the project is open again.
  await expect.poll(async () => (await page.locator('#mixer').boundingBox())?.height).toBeCloseTo(before + 32, 0)
  check()
})

test('the master stays in view beside eight strips, and scrolling the strips leaves it there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const check = await openDense(page)
  const mixer = await box(await show(page, 'Mixer'))
  const master = page.getByRole('region', { name: 'Master' })
  const whole = async (part: Locator) => {
    const { x, y, width, height } = await box(part)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(1280)
    expect(y).toBeGreaterThanOrEqual(mixer.y)
    expect(y + height).toBeLessThanOrEqual(mixer.y + mixer.height)
  }
  for (const name of ['gain', 'low', 'mid', 'high']) await whole(master.getByRole('slider', { name: 'Master ' + name }))
  await whole(master.getByRole('button', { name: 'Master limiter' }))
  await whole(page.getByRole('slider', { name: 'Sub volume' }).last())

  // With the Inspector beside them the strips scroll.
  await page.locator('#inspector-toggle').click()
  const at = (await box(master)).x
  await page.locator('#strips').evaluate(strips => { strips.scrollLeft = strips.scrollWidth })
  expect((await box(master)).x).toBe(at)
  await whole(master)

  // A fader stands upright: up is louder.
  const fader = page.getByRole('slider', { name: 'Sub volume' }).last()
  const { x, y, width, height } = await box(fader)
  expect(height).toBeGreaterThan(width * 2)
  const level = async () => parseFloat((await fader.getAttribute('aria-valuetext'))!)
  const from = await level()
  await page.mouse.click(x + width / 2, y + height * 0.25)
  expect(await level()).toBeGreaterThan(from)
  await page.mouse.click(x + width / 2, y + height * 0.9)
  expect(await level()).toBeLessThan(from)
  check()
})

test('a click on a clip shows it without moving playback, and cues it while stopped', async ({ page }) => {
  const check = await openDense(page)
  const clip = (track: string, bar: number) => page.getByRole('button', { name: `Cue ${track}, bar ${bar}`, exact: true })
  const at = async () => {
    const [bar, beat] = (await page.locator('#position').textContent())!.split('.').map(Number)
    return bar + (beat - 1) / 4
  }
  await clip('Veil', 3).click()
  await expect(page.locator('#position')).toHaveText('03.1.1')
  await page.locator('#play').click()
  await expect(page.locator('#position')).toHaveText(/^03\.[23]/)
  // The playhead moves on by what the clock allows, however long the browser takes over a click.
  const steady = async (act: () => Promise<void>) => {
    const started = Date.now()
    const before = await at()
    await act()
    const after = await at()
    expect(after).toBeGreaterThanOrEqual(before)
    expect(after).toBeLessThan(before + (Date.now() - started) / 60_000 * perMinute + 0.5)
  }
  for (const [track, bar] of [['Felt', 20], ['Sub', 3], ['Ice', 1]] as const) await steady(async () => {
    await clip(track, bar).click()
    await expect(page.locator('#name')).toHaveText(track)
    await expect(page.locator('#bar')).toHaveText(`Bar ${String(bar).padStart(2, '0')}`)
  })
  await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  // A double-click opens the piano roll the same way.
  await steady(async () => {
    await clip('Air', 12).dblclick()
    await expect(page.locator('#roll')).toBeVisible()
    await expect(page.locator('#roll-bar')).toHaveText('Bar 12')
  })
  await page.locator('#stop').click()
  await clip('Felt', 7).click()
  await expect(page.locator('#position')).toHaveText('07.1.1')
  check()
})
