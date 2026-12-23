import { test, expect, type Page } from '@playwright/test'

async function open(page: Page, source: string) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Ice.strudel', mimeType: 'text/plain', buffer: Buffer.from(source) })
  await expect(page.locator('#title')).toHaveText('Ice')
  return async () => {
    expect(errors).toEqual([])
    await expect(page.locator('#error')).toBeHidden()
  }
}

const project = (...tracks: string[]) => `// Ice\nsetcpm(30)\nstack(\n${tracks.join(',\n\n')}\n)\n`
const bars = (bar: string) => `<${Array.from({ length: 8 }, () => `[${bar}]`).join(' ')}>`
const lead = `  // Lead\n  note("${bars('c4 e4 g4 b4 c4 e4 g4 b4')}").s("sawtooth").lpf(1800).release(0.1).gain(0.5).orbit(1).delay(0.3)`
const state = (page: Page, track: string) => page.locator('.track').getByRole('button', { name: track, exact: true })
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })
const voices = (page: Page) => page.locator('#load-voices')

async function menu(page: Page, track: string, item: string) {
  await state(page, track).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item }).click()
}

/** The quietest and the loudest the meter gets over a while. */
function range(page: Page, ms = 1500) {
  return page.evaluate(async time => {
    const meter = document.querySelector<HTMLElement>('.meter i')!
    const levels: number[] = []
    const start = performance.now()
    while (performance.now() - start < time) {
      await new Promise(requestAnimationFrame)
      levels.push(new DOMMatrix(getComputedStyle(meter).transform).a)
    }
    return [Math.min(...levels), Math.max(...levels)]
  }, ms)
}

test('a track freezes while the project plays, takes no voices, and a change plays it live again', async ({ page }) => {
  const check = await open(page, project(lead))
  await page.getByRole('button', { name: 'Audio load', exact: true }).click()
  await page.locator('#play').click()
  await expect(voices(page)).not.toHaveText('0 of 48')
  await menu(page, 'Lead', 'Freeze track')
  await expect(state(page, 'Lead')).toHaveAttribute('aria-description', 'Frozen')
  await expect(page.locator('#live-hint')).toContainText('Lead is frozen.')
  // The bar it froze in plays its notes to the end. From the next one on, no voice is left.
  await expect(voices(page)).toHaveText('0 of 48')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  expect((await range(page))[0]).toBeGreaterThan(0.3)
  // Freezing is not an edit.
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(page.locator('iframe')).toHaveCount(0)

  await page.locator('.track').getByRole('slider', { name: 'Lead volume' }).press('ArrowDown')
  await expect(state(page, 'Lead')).not.toHaveAttribute('aria-description')
  await expect(page.locator('#live-hint')).toContainText('Lead changed, so it plays live again.')
  await expect(voices(page)).not.toHaveText('0 of 48')
  await check()
})

test('mute, a stop and a start inside a bar work on a frozen track', async ({ page }) => {
  // A bar lasts five seconds here, so what is heard within half of one cannot have waited for the next.
  const check = await open(page, project(lead).replace('setcpm(30)', 'setcpm(12)'))
  const beat = (number: number) => expect(page.locator('#position')).toHaveText(new RegExp(`^\\d+\\.${number}\\.`), { timeout: 10_000 })
  const soon = { timeout: 2500 }
  const mute = page.getByRole('button', { name: 'Mute Lead' }).first()
  await menu(page, 'Lead', 'Freeze track')
  await expect(state(page, 'Lead')).toHaveAttribute('aria-description', 'Frozen')
  await page.locator('#play').click()
  await expect.poll(async () => (await range(page, 100))[0], soon).toBeGreaterThan(0.3)
  await mute.click()
  await expect.poll(async () => (await range(page, 100))[1], soon).toBeLessThan(0.05)
  // Back on after the bar has started, so its notes play it to the end.
  await beat(4)
  await beat(1)
  await mute.click()
  await expect.poll(async () => (await range(page, 100))[0], soon).toBeGreaterThan(0.3)
  // Pause, and go on from the middle of the bar.
  await beat(2)
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await page.locator('#play').click()
  await expect.poll(async () => (await range(page, 100))[0], soon).toBeGreaterThan(0.3)
  await check()
})

test('Pump lowers a frozen track, and a frozen track still lowers its target', async ({ page }) => {
  const pad = `  // Pad\n  note("<[c3 _ _ _ _ _ _ _]>").s("sawtooth").attack(0.001).sustain(1).release(0.01).gain(0.5).orbit(1)`
  const kick = `  // Kick\n  note("<[c2 ~ c2 ~ c2 ~ c2 ~]>").s("sbd").gain(0).orbit(2)\n    .duckorbit(1).duckdepth(1).duckonset(0.005).duckattack(0.3)`
  const check = await open(page, project(kick, pad))
  for (const track of ['Pad', 'Kick']) {
    await menu(page, track, 'Freeze track')
    await expect(state(page, track)).toHaveAttribute('aria-description', 'Frozen')
    await page.locator('#play').click()
    await expect.poll(async () => (await range(page, 500))[1]).toBeGreaterThan(0.6)
    const [low, high] = await range(page)
    expect(high - low).toBeGreaterThan(0.3)
    await page.locator('#stop').click()
  }
  await check()
})

test('the Inspector shows how far freezing is, stops it, and an edit stops it too', async ({ page }) => {
  const notes = Array.from({ length: 32 }, (_, bar) => `[${'cdefgab'[bar % 7]}${1 + bar % 5} ~ ~ ~ ~ ~ ~ ~]`).join(' ')
  const wide = `  // Wide\n  note("<${notes}>").s("supersaw").unison(16).release(2).gain(0.5).orbit(1).room(0.8).roomsize(10)`
  const check = await open(page, project(wide))
  if (!await inspector(page).isVisible()) await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const freeze = inspector(page).locator('#freeze-track')
  await freeze.click()
  await expect(freeze).toHaveText(/^Cancel freezing \(\d+%\)$/)
  await expect(state(page, 'Wide')).toHaveAttribute('aria-description', 'Freezing')
  await freeze.click()
  await expect(freeze).toHaveText('Freeze track')
  await expect(page.locator('iframe')).toHaveCount(0)

  await freeze.click()
  await expect(freeze).toHaveText(/^Cancel freezing/)
  await page.locator('.track').getByRole('slider', { name: 'Wide volume' }).press('ArrowDown')
  await expect(page.locator('#live-hint')).toContainText('Wide changed, so it stays live.')
  await expect(freeze).toHaveText('Freeze track')
  await expect(state(page, 'Wide')).not.toHaveAttribute('aria-description')
  await check()
})
