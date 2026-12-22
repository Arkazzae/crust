import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const names = ['Pulse Drum', 'Sub Bass', 'Glass Keys', 'Cloud Pad', 'Soft Pluck']
const header = (page: Page, name: string) => page.locator('.track').filter({ has: page.getByRole('button', { name, exact: true }) })
const order = (page: Page) => page.locator('.track').evaluateAll(items => items.map(item => item.querySelector('.track-name')!.getAttribute('aria-label')))

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('.track')).toHaveCount(5)
  return () => expect(errors).toEqual([])
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.locator('#settings summary').click()
  await page.locator('#export').click()
  return readFileSync(await (await pending).path(), 'utf8')
}

/** Drag a header by its name to a part of another header's height. */
async function drag(page: Page, name: string, to: string, part: number, drop = true) {
  const from = (await header(page, name).locator('.track-name').boundingBox())!
  const target = (await header(page, to).boundingBox())!
  await page.mouse.move(from.x + 30, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 30, target.y + target.height * part, { steps: 8 })
  if (drop) await page.mouse.up()
}

test('a track moves by its header, keeps its mix and undoes in one step', async ({ page }) => {
  const check = await open(page)
  expect(await order(page)).toEqual(names)
  await header(page, 'Soft Pluck').getByRole('button', { name: 'Mute Soft Pluck' }).click()
  await drag(page, 'Soft Pluck', 'Sub Bass', 0.2, false)
  await expect(page.locator('.track.gap-above')).toHaveText(/Sub Bass/)
  await page.mouse.up()
  const moved = ['Pulse Drum', 'Soft Pluck', 'Sub Bass', 'Glass Keys', 'Cloud Pad']
  expect(await order(page)).toEqual(moved)
  await expect(page.locator('.gap-above, .gap-below, .carried')).toHaveCount(0)
  await expect(page.locator('#name')).toHaveText('Soft Pluck')
  await expect(header(page, 'Soft Pluck').getByRole('button', { name: 'Mute Soft Pluck' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.lane.quiet')).toHaveCount(1)
  const text = await download(page)
  expect(text.length).toBe(demo.length)
  expect([...text.matchAll(/^ {2}\/\/ (.+)$/gm)].map(match => match[1])).toEqual(moved)

  // Down past the last track, then a press that does not move still chooses a track.
  await drag(page, 'Pulse Drum', 'Cloud Pad', 0.9)
  expect(await order(page)).toEqual(['Soft Pluck', 'Sub Bass', 'Glass Keys', 'Cloud Pad', 'Pulse Drum'])
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()
  await expect(page.locator('#name')).toHaveText('Glass Keys')
  await page.locator('#undo').click()
  await page.locator('#undo').click()
  expect(await order(page)).toEqual(names)
  expect(await download(page)).toBe(demo)

  // Escape, a drop where the track already is, and the fader leave the order alone.
  await drag(page, 'Pulse Drum', 'Cloud Pad', 0.9, false)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await drag(page, 'Sub Bass', 'Glass Keys', 0.2)
  expect(await order(page)).toEqual(names)
  await expect(page.locator('#undo')).toBeDisabled()
  check()
})

test('Alt with the arrows and the menu move a track, and playback goes on', async ({ page }) => {
  const check = await open(page)
  await page.locator('#play').click()
  await expect(page.locator('#position')).toHaveText(/^01\.[2-4]/)
  await page.getByRole('button', { name: 'Sub Bass', exact: true }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('#arrange-status')).toHaveText('Moved Sub Bass to place 1')
  await expect(page.getByRole('button', { name: 'Sub Bass', exact: true })).toBeFocused()
  await page.keyboard.press('Alt+ArrowUp')
  await page.keyboard.press('Alt+ArrowDown')
  expect(await order(page)).toEqual(names)
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')

  await header(page, 'Cloud Pad').click({ button: 'right', position: { x: 4, y: 4 } })
  await page.getByRole('menuitem', { name: 'Move down' }).click()
  expect(await order(page)).toEqual(['Pulse Drum', 'Sub Bass', 'Glass Keys', 'Soft Pluck', 'Cloud Pad'])
  await header(page, 'Cloud Pad').click({ button: 'right', position: { x: 4, y: 4 } })
  await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await page.locator('#stop').click()
  check()
})
