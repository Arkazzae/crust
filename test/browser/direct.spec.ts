import { test, expect, type Locator, type Page } from '@playwright/test'

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
  return () => expect(errors).toEqual([])
}

const menu = (page: Page) => page.getByRole('menu')
const box = async (locator: Locator) => (await locator.boundingBox())!
// Dragged sizes snap to an eighth of a rem, two pixels at 1440 × 900.
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(2)

async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  const { x, y, width, height } = await box(handle)
  const from = { x: x + Math.min(width / 2, 40), y: y + Math.min(height / 2, 40) }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 })
  await page.mouse.up()
}

test('a right-click opens a menu for the clip under the pointer', async ({ page }) => {
  const check = await open(page)
  const clip = page.getByRole('button', { name: 'Cue Glass Keys, bar 3' })
  await clip.click({ button: 'right' })
  await expect(menu(page)).toHaveAccessibleName('Glass Keys, bar 3')
  await expect(clip).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('#bar')).toHaveText('Bar 03')
  await menu(page).getByRole('menuitem', { name: 'Copy bar' }).click()
  await expect(menu(page)).toBeHidden()

  // The menu acts on the clip it opened on.
  const empty = page.getByRole('button', { name: 'Cue Sub Bass, bar 1' })
  await expect(empty).not.toHaveClass(/filled/)
  await empty.click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem', { name: 'Clear bar' })).toBeDisabled()
  await menu(page).getByRole('menuitem', { name: 'Paste bar' }).click()
  await expect(empty).toHaveClass(/filled/)
  await empty.click({ button: 'right' })
  await menu(page).getByRole('menuitem', { name: 'Clear bar' }).click()
  await expect(empty).not.toHaveClass(/filled/)

  // A menu opened in the corner stays on screen.
  const last = page.getByRole('button', { name: 'Cue Soft Pluck, bar 8' })
  const corner = await box(last)
  await last.click({ button: 'right', position: { x: corner.width - 2, y: corner.height - 2 } })
  const shown = await box(menu(page))
  expect(shown.x).toBeGreaterThanOrEqual(0)
  expect(shown.y).toBeGreaterThanOrEqual(0)
  expect(shown.x + shown.width).toBeLessThanOrEqual(1440)
  expect(shown.y + shown.height).toBeLessThanOrEqual(900)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeHidden()
  check()
})

test('the keyboard opens and walks a menu, and its keys never reach the Studio shortcuts', async ({ page }) => {
  const check = await open(page)
  const clip = page.getByRole('button', { name: 'Cue Glass Keys, bar 2' })
  await clip.click()
  await page.keyboard.press('Shift+F10')
  await expect(menu(page)).toHaveAccessibleName('Glass Keys, bar 2')
  await expect(menu(page).getByRole('menuitem', { name: 'Play from bar 2' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page).getByRole('menuitem', { name: 'Edit in piano roll' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(menu(page).getByRole('menuitem', { name: 'Show in Code' })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(menu(page).getByRole('menuitem', { name: 'Play from bar 2' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeHidden()
  await expect(clip).toBeFocused()

  // Space chooses the item instead of starting playback.
  await page.keyboard.press('Shift+F10')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(menu(page)).toBeHidden()
  await expect(page.locator('#roll')).toBeVisible()
  await expect(page.locator('#roll-bar')).toHaveText('Bar 02')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  check()
})

test('track headers and faders answer a right-click and a double-click', async ({ page }) => {
  const check = await open(page)
  const header = page.locator('.track').nth(1)
  const name = header.getByRole('button', { name: 'Sub Bass', exact: true })
  await name.click({ button: 'right' })
  await expect(menu(page)).toHaveAccessibleName('Sub Bass')
  await menu(page).getByRole('menuitemcheckbox', { name: 'Mute' }).click()
  await expect(header.getByRole('button', { name: 'Mute Sub Bass' })).toHaveAttribute('aria-pressed', 'true')
  await name.click({ button: 'right' })
  await expect(menu(page).getByRole('menuitemcheckbox', { name: 'Mute' })).toHaveAttribute('aria-checked', 'true')
  await expect(menu(page).getByRole('menuitem', { name: 'Remove track…' })).toBeEnabled()
  await page.keyboard.press('Escape')

  // A double-click on a fader returns it to the value Strudel plays without the call.
  const volume = header.getByRole('slider', { name: 'Sub Bass volume' })
  await expect(volume).not.toHaveAttribute('aria-valuetext', '0.0 dB')
  await volume.dblclick()
  await expect(volume).toHaveAttribute('aria-valuetext', '0.0 dB')

  // A double-click on a name opens the Inspector, and on a clip the piano roll at that bar.
  await name.dblclick()
  await expect(page.locator('#inspector')).toBeVisible()
  await expect(page.locator('#inspector-name')).toHaveText('Sub Bass')
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 6' }).dblclick()
  await expect(page.locator('#roll')).toBeVisible()
  await expect(page.locator('#roll-bar')).toHaveText('Bar 06')
  await expect(page.locator('#name')).toHaveText('Glass Keys')
  check()
})

test('the ruler, the rack, the dials and the mixer have menus of their own', async ({ page }) => {
  const check = await open(page)
  const seek = page.locator('#seek')
  const ruler = await box(seek)
  await seek.click({ button: 'right', position: { x: ruler.width * 4.5 / 8, y: ruler.height / 2 } })
  await expect(menu(page)).toHaveAccessibleName('Bar 5')
  await menu(page).getByRole('menuitem', { name: 'Cue bar 5' }).click()
  await expect(page.locator('#position')).toHaveText('05.1.1')

  const dial = page.locator('#readings .editable .dial').first()
  const original = await dial.getAttribute('aria-valuenow')
  await dial.focus()
  await page.keyboard.press('ArrowUp')
  await expect(dial).not.toHaveAttribute('aria-valuenow', original!)
  await dial.click({ button: 'right' })
  await expect(menu(page)).toHaveAccessibleName((await dial.getAttribute('aria-label'))!)
  await menu(page).getByRole('menuitem', { name: 'Reset' }).click()
  await expect(dial).toHaveAttribute('aria-valuenow', original!)

  const aura = page.locator('.insert').filter({ hasText: 'Aura' })
  const power = page.getByRole('button', { name: 'Aura power' })
  const was = await power.getAttribute('aria-pressed')
  await aura.click({ button: 'right' })
  await expect(menu(page)).toHaveAccessibleName('Aura')
  await menu(page).getByRole('menuitemcheckbox', { name: 'On' }).click()
  await expect(power).toHaveAttribute('aria-pressed', String(was !== 'true'))

  await page.getByRole('button', { name: 'Mixer', exact: true }).click()
  const strip = page.locator('#strips .strip').nth(2)
  await strip.click({ button: 'right', position: { x: 4, y: 4 } })
  await expect(menu(page)).toHaveAccessibleName('Glass Keys')
  await menu(page).getByRole('menuitemcheckbox', { name: 'Solo' }).click()
  await expect(strip.getByRole('button', { name: 'Solo Glass Keys' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.track').nth(2).getByRole('button', { name: 'Solo Glass Keys' })).toHaveAttribute('aria-pressed', 'true')
  check()
})

test('dividers resize the lower panel, the headers and the rows, and keep the sizes', async ({ page }) => {
  const check = await open(page)
  const devices = page.locator('#devices')
  const caption = page.locator('.caption')
  const headers = page.locator('.track')
  const lower = page.getByRole('separator', { name: 'Resize the lower panel' })
  const rail = page.getByRole('separator', { name: 'Resize the track headers' })
  const panel = (await box(devices)).height
  const column = (await box(caption)).width
  const fit = (await box(headers.first())).height

  await drag(page, lower, 0, -80)
  near((await box(devices)).height, panel + 80)
  // Arrow keys move a divider a rem at a time.
  await rail.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  near((await box(caption)).width, column + 32)
  // The edge under a header sets every row. Taller rows scroll under the ruler.
  const row = (await box(headers.first())).height
  await drag(page, page.locator('.row-grip').first(), 0, 64)
  for (const header of await headers.all()) near((await box(header)).height, row + 64)
  const arrangement = page.locator('#arrangement')
  expect(await arrangement.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await arrangement.evaluate(element => { element.scrollTop = element.scrollHeight })
  near((await box(page.locator('#ruler'))).y, (await box(arrangement)).y)

  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.reload()
  await expect(headers).toHaveCount(5)
  near((await box(devices)).height, panel + 80)
  near((await box(caption)).width, column + 32)
  near((await box(headers.first())).height, row + 64)

  // A double-click gives a size back to the window.
  await lower.dblclick()
  await rail.dblclick()
  await page.locator('.row-grip').first().dblclick()
  expect((await box(devices)).height).toBeCloseTo(panel, 0)
  expect((await box(caption)).width).toBeCloseTo(column, 0)
  expect((await box(headers.first())).height).toBeCloseTo(fit, 0)
  expect(await arrangement.evaluate(element => getComputedStyle(element).overflowY)).toBe('hidden')
  check()
})

test('an Escape puts a dragged size back', async ({ page }) => {
  const check = await open(page)
  const devices = page.locator('#devices')
  const panel = (await box(devices)).height
  const grip = await box(page.getByRole('separator', { name: 'Resize the lower panel' }))
  await page.mouse.move(grip.x + 400, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 400, grip.y + grip.height / 2 - 60, { steps: 3 })
  near((await box(devices)).height, panel + 60)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect((await box(devices)).height).toBeCloseTo(panel, 0)
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  check()
})

test('dragged sizes scale with the screen and step aside on a phone', async ({ page, browser }) => {
  const check = await open(page)
  const devices = page.locator('#devices')
  const caption = page.locator('.caption')
  const lower = page.getByRole('separator', { name: 'Resize the lower panel' })
  const rail = page.getByRole('separator', { name: 'Resize the track headers' })
  await drag(page, lower, 0, -80)
  await rail.focus()
  await page.keyboard.press('ArrowRight')
  const panel = (await box(devices)).height
  const column = (await box(caption)).width
  const root = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  const small = await root()

  await page.setViewportSize({ width: 2160, height: 1350 })
  // Firefox rounds the scale itself, to 23.97 px here.
  const scale = await root() / small
  expect(scale).toBeCloseTo(1.5, 2)
  expect((await box(devices)).height).toBeCloseTo(panel * scale, 0)
  expect((await box(caption)).width).toBeCloseTo(column * scale, 0)

  // A phone stacks the panels and keeps its own sizes.
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(lower).toBeHidden()
  await expect(rail).toBeHidden()
  await expect(page.locator('.row-grip').first()).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  const fresh = await browser.newPage({ viewport: { width: 375, height: 812 } })
  await fresh.goto(page.url())
  await expect(fresh.locator('.track')).toHaveCount(5)
  expect((await box(devices)).height).toBeCloseTo((await box(fresh.locator('#devices'))).height, 0)
  expect((await box(caption)).width).toBeCloseTo((await box(fresh.locator('.caption'))).width, 0)
  await fresh.close()
  check()
})

test('the gear menu stays above the arrangement, its dividers and an open drawer', async ({ page }) => {
  const check = await open(page)
  // Every point of the open menu belongs to it, not to what lies beneath.
  const covered = () => page.evaluate(() => {
    const menu = document.querySelector('#settings .menu')!
    const { left, top, right, bottom } = menu.getBoundingClientRect()
    const misses: string[] = []
    // Off the rounded corners, every six pixels.
    for (let y = top + 6; y < bottom - 6; y += 6)
      for (let x = left + 6; x < right - 6; x += 6) {
        const hit = document.elementFromPoint(x, y)
        if (hit && !menu.contains(hit)) misses.push(`${Math.round(x)},${Math.round(y)} ${hit.id || hit.className}`)
      }
    return misses
  })
  const settings = page.locator('#settings summary')
  await settings.click()
  await expect(page.locator('#settings .menu')).toBeVisible()
  expect(await covered()).toEqual([])

  await settings.click()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.locator('#inspector-toggle').click()
  await expect(page.locator('#inspector')).toBeVisible()
  await settings.click()
  await expect(page.locator('#settings .menu')).toBeVisible()
  expect(await covered()).toEqual([])
  check()
})

test('the side panels resize from their inner edge', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const inspector = page.locator('#inspector')
  const width = (await box(inspector)).width
  await drag(page, page.getByRole('separator', { name: 'Resize the Inspector' }), 48, 0)
  near((await box(inspector)).width, width + 48)
  await page.getByRole('separator', { name: 'Resize the Inspector' }).press('End')
  expect((await box(inspector)).width).toBeGreaterThan(width + 48)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
  check()
})

test('kept sizes give way to a smaller window and to the toolbar', async ({ page }) => {
  const check = await open(page)
  const overflow = () => page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])
  const lower = page.getByRole('separator', { name: 'Resize the lower panel' })
  await lower.press('Home')
  expect(await overflow()).toEqual([0, 0])
  await lower.press('Enter')
  await drag(page, lower, 0, -80)
  const panel = (await box(page.locator('#devices'))).height
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(overflow).toEqual([0, 0])
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(async () => (await box(page.locator('#devices'))).height).toBeCloseTo(panel, 0)

  // Both side panels at their widest and the widest headers still leave the toolbar its buttons.
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  await page.getByRole('separator', { name: 'Resize the Inspector' }).press('End')
  await page.getByRole('separator', { name: 'Resize the Browser' }).press('Home')
  await page.getByRole('separator', { name: 'Resize the track headers' }).press('End')
  for (const id of ['undo', 'redo', 'copy-bar', 'paste-bar', 'clear-bar', 'zoom-out', 'zoom-in']) {
    expect((await box(page.locator('#' + id))).width).toBeCloseTo(35, 0)
  }
  expect(await overflow()).toEqual([0, 0])
  check()
})
