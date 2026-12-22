import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { readProject } from '../../src/project/read.ts'
import { openDense } from './dense.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const cell = (page: Page, pitch: string, step: number) => page.getByRole('button', { name: `${pitch}, step ${step}`, exact: true })
const key = (page: Page, step: number) => page.locator('#steps button').nth(step - 1)
const blocks = (page: Page) => page.locator('#piano .notes i:not(.playhead)')
const middle = async (locator: Locator, part = 0.5) => {
  await locator.scrollIntoViewIfNeeded()
  const { x, y, width, height } = (await locator.boundingBox())!
  return { x: x + width * part, y: y + height / 2 }
}

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await page.locator('#roll-toggle').click()
  await expect(page.locator('#roll')).toBeVisible()
  return () => expect(errors).toEqual([])
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.locator('#settings summary').click()
  await page.locator('#export').click()
  return readFileSync(await (await pending).path(), 'utf8')
}
/** Bar 1 of Glass Keys as written. */
async function written(page: Page) {
  const text = await download(page)
  return readProject(text).tracks[2].notes.match(/\[(?:[^[\]]|\[[^\]]*\])*\]/)![0].slice(1, -1).trim()
}

async function drag(page: Page, from: { x: number, y: number }, to: { x: number, y: number }, { button = 'left' as 'left' | 'right', drop = true } = {}) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down({ button })
  await page.mouse.move(to.x, to.y, { steps: 8 })
  if (drop) await page.mouse.up({ button })
}

test('the left button places, moves and stretches notes, and a new note is as long as the last one', async ({ page }) => {
  const check = await open(page)
  await page.locator('#clear-bar').click()
  await expect(blocks(page)).toHaveCount(0)

  // The note is there while the button is still down.
  const c4 = await middle(cell(page, 'C4', 1))
  await page.mouse.move(c4.x, c4.y)
  await page.mouse.down()
  await expect(blocks(page)).toHaveText(['C4'])
  await expect(page.locator('#undo')).toBeEnabled()
  await page.mouse.up()
  expect(await written(page)).toBe('c4 ' + Array(15).fill('~').join(' '))

  // By its right end it gets longer. By its body it goes to another step and pitch.
  await drag(page, await middle(cell(page, 'C4', 1), 0.95), await middle(cell(page, 'C4', 3)))
  expect(await written(page)).toBe('c4 _ _ ' + Array(13).fill('~').join(' '))
  await drag(page, await middle(cell(page, 'C4', 2)), await middle(cell(page, 'E4', 6)))
  expect(await written(page)).toBe('~ ~ ~ ~ e4 _ _ ' + Array(9).fill('~').join(' '))
  await cell(page, 'G4', 9).click()
  expect(await written(page)).toBe('~ ~ ~ ~ e4 _ _ ~ g4 _ _ ~ ~ ~ ~ ~')

  // A click on a note keeps it. Shift and drag copies it.
  await cell(page, 'G4', 10).click()
  await page.keyboard.down('Shift')
  await drag(page, await middle(cell(page, 'G4', 9)), await middle(cell(page, 'A4', 13)))
  await page.keyboard.up('Shift')
  const full = '~ ~ ~ ~ e4 _ _ ~ g4 _ _ ~ a4 _ _ ~'
  expect(await written(page)).toBe(full)
  await expect(blocks(page)).toHaveText(['E4', 'G4', 'A4'])

  // Escape drops a note that is still held, and each drag is one undo step.
  await drag(page, await middle(cell(page, 'E4', 5)), await middle(cell(page, 'B4', 1)), { drop: false })
  await expect(blocks(page)).toHaveText(['B4', 'G4', 'A4'])
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(blocks(page)).toHaveText(['E4', 'G4', 'A4'])
  for (let i = 0; i < 6; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  check()
})

test('the right button removes notes, and on an empty place opens the menu of the bar', async ({ page }) => {
  const check = await open(page)
  const before = await blocks(page).count()
  expect(before).toBeGreaterThan(4)
  await cell(page, 'C4', 1).click({ button: 'right' })
  await expect(blocks(page)).toHaveCount(before - 1)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.locator('#undo').click()

  // A drag takes every note it crosses, as one step.
  await page.locator('#clear-bar').click()
  for (const step of [2, 5, 9]) await cell(page, 'D4', step).click()
  await drag(page, await middle(cell(page, 'D4', 2)), await middle(cell(page, 'D4', 10)), { button: 'right' })
  await expect(blocks(page)).toHaveCount(0)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.locator('#undo').click()
  await expect(blocks(page)).toHaveCount(3)

  await cell(page, 'F4', 14).click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveAccessibleName('Glass Keys, bar 1')
  await page.keyboard.press('Escape')
  check()
})

test('the keys do what the mouse does', async ({ page }) => {
  const check = await open(page)
  await page.locator('#clear-bar').click()
  await cell(page, 'C4', 1).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Alt+ArrowUp')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(cell(page, 'C#4', 2)).toBeFocused()
  await expect(cell(page, 'C#4', 2)).toHaveAttribute('aria-pressed', 'true')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, c#4')
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, holds c#4')
  await page.keyboard.press('Delete')
  await expect(blocks(page)).toHaveCount(0)
  await expect(cell(page, 'C#4', 2)).toBeFocused()
  check()
})

test('a note keeps its velocity when it moves', async ({ page }) => {
  const check = await open(page)
  await page.locator('#clear-bar').click()
  await cell(page, 'C4', 1).click()
  const level = (step: number) => page.getByRole('slider', { name: new RegExp(`^Velocity, step ${step},`) })
  await level(1).press('PageDown')
  await level(1).press('PageDown')
  await expect(level(1)).toHaveAttribute('aria-valuetext', '50%')
  await drag(page, await middle(cell(page, 'C4', 1), 0.3), await middle(cell(page, 'D4', 7), 0.3))
  await expect(level(7)).toHaveAttribute('aria-valuetext', '50%')
  check()
})

test('the roll grows over the arrangement and gives the room back', async ({ page }) => {
  const check = await openDense(page)
  await page.locator('#roll-toggle').click()
  const roll = page.locator('#roll')
  const small = (await roll.boundingBox())!
  await page.getByRole('button', { name: 'Enlarge the piano roll' }).click()
  const large = (await roll.boundingBox())!
  expect(large.height).toBeGreaterThan(small.height * 2.5)
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
  await expect(page.locator('#arrangement')).toBeHidden()
  await expect(page.locator('#keyboard')).toBeHidden()

  // The whole keyboard scrolls, and the steps stay above their velocities.
  await page.locator('#piano').evaluate(piano => { piano.scrollTop = 0 })
  await expect(cell(page, 'B7', 1)).toBeInViewport()
  await page.locator('#piano').evaluate(piano => { piano.scrollTop = piano.scrollHeight })
  await expect(cell(page, 'C1', 1)).toBeInViewport()
  const step = (await cell(page, 'C1', 32).boundingBox())!
  const slot = (await page.locator('#velocity .slot').nth(31).boundingBox())!
  expect(slot.x).toBeCloseTo(step.x, 0)
  expect(slot.width).toBeCloseTo(step.width, 0)

  // Control and the wheel zoom the rows around the pointer, and a plain wheel scrolls.
  await cell(page, 'C4', 1).scrollIntoViewIfNeeded()
  const row = (await cell(page, 'C4', 8).boundingBox())!
  await page.mouse.move(row.x + 4, row.y + row.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -60)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await cell(page, 'C4', 8).boundingBox())!.height).toBeGreaterThan(row.height * 1.2)
  const zoomed = (await cell(page, 'C4', 8).boundingBox())!
  expect(zoomed.y).toBeLessThanOrEqual(row.y + row.height / 2)
  expect(zoomed.y + zoomed.height).toBeGreaterThanOrEqual(row.y + row.height / 2)

  await page.keyboard.press('Escape')
  await expect(page.locator('#arrangement')).toBeVisible()
  expect(await roll.boundingBox()).toEqual(small)
  await page.getByRole('button', { name: 'Enlarge the piano roll' }).click()
  await page.locator('#mixer-toggle').click()
  await expect(page.locator('#arrangement')).toBeVisible()
  await expect(page.locator('#keyboard')).toBeVisible()
  check()
})

test('a note sounds as it is placed and a key when it is pressed, without starting playback', async ({ page }) => {
  const check = await open(page)
  const loudest = () => page.evaluate(() => new Promise<number>(resolve => {
    let most = 0
    let frames = 40
    const look = () => {
      most = Math.max(most, Number(/scaleX\(([\d.e-]+)\)/.exec(document.querySelector<HTMLElement>('.meter i')!.style.transform)?.[1] ?? 0))
      if (--frames) requestAnimationFrame(look)
      else resolve(most)
    }
    look()
  }))
  const pitch = await middle(page.locator('#piano .pitch', { hasText: /^E4$/ }))
  // The first press also starts the audio, which takes a moment.
  await expect(async () => {
    await page.mouse.click(pitch.x, pitch.y)
    expect(await loudest()).toBeGreaterThan(0.1)
  }).toPass({ timeout: 10_000 })
  await expect.poll(loudest, { timeout: 10_000 }).toBeLessThan(0.05)
  await cell(page, 'G4', 16).click()
  expect(await loudest()).toBeGreaterThan(0.1)
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await expect(page.locator('#position')).toHaveText('01.1.1')
  check()
})
