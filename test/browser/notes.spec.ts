import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { readProject } from '../../src/project/read.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2
const key = (page: Page, step: number) => page.locator('#steps button').nth(step - 1)
const cell = (page: Page, pitch: string, step: number) => page.getByRole('button', { name: `${pitch}, step ${step}`, exact: true })

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

/** The first bar of a track, as written. */
function firstBar(text: string, track: number) {
  const { start, end } = readProject(text).tracks[track].literal
  const notes = text.slice(start + 2, end - 1)
  return notes.slice(0, notes.indexOf('] [') + 1)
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

test('keys hold a note longer with Shift and an arrow, and switch the whole note off', async ({ page }) => {
  const check = await open(page)
  await key(page, 2).click()
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, rest')
  await key(page, 1).focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, holds c4')
  await expect(key(page, 1)).toBeFocused()
  // The next note stops it growing further.
  await page.keyboard.press('Shift+ArrowRight')
  expect(firstBar(await download(page), keys)).toBe(firstBar(demo, keys).replace('[c4 e4 g4', '[c4 _ g4'))

  // A click on a held step switches the whole note off, and a second click brings back its length.
  await key(page, 2).click()
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, rest')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, rest')
  await key(page, 1).click()
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, holds c4')
  await key(page, 1).focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, rest')
  await check()
})

test('the roll stretches a note by dragging and stacks a chord that the keys transpose together', async ({ page }) => {
  const check = await open(page)
  await page.locator('#roll-toggle').click()
  await page.locator('#clear-bar').click()
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, rest')

  const from = await cell(page, 'C4', 1).boundingBox()
  const to = await cell(page, 'C4', 4).boundingBox()
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(key(page, 4)).toHaveAccessibleName('Step 4, holds c4')
  await expect(cell(page, 'C4', 1)).toHaveAttribute('aria-pressed', 'true')
  await expect(cell(page, 'C4', 3)).toHaveClass(/held/)

  await cell(page, 'E4', 1).click()
  await cell(page, 'G4', 1).click()
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, chord c4 e4 g4')
  await expect(key(page, 1).locator('b')).toHaveText('c4 +2')
  await key(page, 1).focus()
  await page.keyboard.press('ArrowUp')
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, chord c#4 f4 g#4')
  const rest = Array(12).fill('~').join(' ')
  expect(firstBar(await download(page), keys)).toBe(`[[c#4,f4,g#4] _ _ _ ${rest}]`)

  // A click inside the held part ends the chord there and starts a new note.
  await cell(page, 'A4', 3).click()
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, holds c#4 f4 g#4')
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, a4')
  await expect(key(page, 4)).toHaveAccessibleName('Step 4, rest')
  for (let i = 0; i < 6; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await check()
})

test('the project length adds empty bars, asks before removing notes and undoes exactly', async ({ page }) => {
  const check = await open(page)
  const length = page.getByRole('combobox', { name: 'Project length' })
  await expect(length).toHaveValue('8')
  await length.selectOption('16')
  await expect(page.locator('#marks span')).toHaveCount(16)
  await expect(page.getByRole('button', { name: /^Cue Glass Keys, bar \d+$/ })).toHaveCount(16)
  await expect(page.locator('#length')).toHaveText('00:36.9')
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 16' }).click()
  await expect(page.locator('#bar')).toHaveText('Bar 16')
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, rest')
  await key(page, 1).click()
  await page.locator('#next').click()
  await expect(page.locator('#position')).toHaveText('01.1.1')

  // Removing bars that hold notes asks first. Cancel keeps the length.
  await length.selectOption('4')
  const dialog = page.getByRole('dialog', { name: 'Remove bars 5–16?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(length).toHaveValue('16')
  await length.selectOption('4')
  await dialog.getByRole('button', { name: 'Remove' }).click()
  await expect(length).toHaveValue('4')
  await expect(page.locator('#marks span')).toHaveCount(4)
  await expect(page.locator('#bar')).toHaveText('Bar 01')

  for (let i = 0; i < 3; i++) await page.locator('#undo').click()
  await expect(length).toHaveValue('8')
  expect(await download(page)).toBe(demo)
  await check()
})

test('the Inspector moves a track to 32 steps and back, and refuses a change that would move notes', async ({ page }) => {
  const check = await open(page)
  await page.locator('#inspector-toggle').click()
  const grid = page.getByRole('combobox', { name: 'Glass Keys grid' })
  await expect(grid).toHaveValue('16')
  await grid.selectOption('32')
  await expect(page.locator('#steps button')).toHaveCount(32)
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, c4')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, holds c4')
  await expect(page.locator('#step-count')).toHaveText('32 / 32')
  // A thirty-second note cannot go back to sixteenths.
  await key(page, 2).click()
  await key(page, 1).click()
  await key(page, 1).focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, rest')
  await grid.selectOption('16')
  await expect(page.locator('#error')).toContainText('Notes in bar 1 start or end between sixteenth steps')
  await expect(grid).toHaveValue('32')
  for (let i = 0; i < 4; i++) await page.locator('#undo').click()
  await expect(grid).toHaveValue('16')
  expect(await download(page)).toBe(demo)
  // The notice about the refused change hides on its own.
  await expect(page.locator('#error')).toBeHidden({ timeout: 8000 })
  await check()
})
