import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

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

/** Points on the ruler, by bar line. The bracket is on its upper edge and the bar numbers are below it. */
async function ruler(page: Page) {
  const box = (await page.locator('#seek').boundingBox())!
  return {
    at: (line: number) => box.x + line * box.width / 8,
    top: box.y + 4,
    middle: box.y + box.height * 0.7,
  }
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move(...to, { steps: 5 })
  await page.mouse.up()
}

/** Where the bracket sits, in bars. */
const bracket = (page: Page) => page.evaluate(() => {
  const outer = document.getElementById('seek')!.getBoundingClientRect()
  const inner = document.getElementById('loop-range')!.getBoundingClientRect()
  const bar = outer.width / 8
  return [(inner.left - outer.left) / bar, (inner.right - outer.left) / bar].map(line => Math.round(line * 100) / 100)
})

/** Watch every frame for a while: the bars that played, in order, and the loudest meter reading. */
const watch = (page: Page, ms: number) => page.evaluate(ms => new Promise<{ bars: number[], peak: number }>(resolve => {
  const bars: number[] = []
  let peak = 0
  let last = -1
  const until = performance.now() + ms
  const meter = document.querySelector('.meter i')!
  const position = document.getElementById('position')!
  const frame = () => {
    const [bar, beat, step] = position.textContent!.split('.').map(Number)
    const at = bar * 16 + (beat - 1) * 4 + step
    // A new entry for every bar, also when the same one starts again.
    if (bars.at(-1) !== bar || at < last) bars.push(bar)
    last = at
    peak = Math.max(peak, new DOMMatrix(getComputedStyle(meter).transform).a)
    if (performance.now() < until) requestAnimationFrame(frame)
    else resolve({ bars, peak })
  }
  frame()
}), ms)

const loopButton = (page: Page) => page.getByRole('button', { name: 'Loop', exact: true })

test('Shift and drag on the ruler loops those bars, Loop leaves them and Stop returns to the first', async ({ page }) => {
  const check = await open(page)
  const position = page.locator('#position')
  const { at, middle } = await ruler(page)
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop the whole project')
  await page.keyboard.down('Shift')
  await drag(page, [at(3.5), middle], [at(3.2), middle])
  await page.keyboard.up('Shift')
  await expect.poll(() => bracket(page)).toEqual([3, 4])
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop bar 4')
  await expect(page.locator('#arrange-status')).toHaveText('Loop bar 4')
  await expect(position).toHaveText('04.1.1')

  // A bar lasts 2.3 seconds, so this sees the end of the first pass and the start of the next.
  await page.locator('#play').click()
  await expect(position).not.toHaveText('04.1.1')
  const looped = await watch(page, 3000)
  expect(looped.bars).toEqual([4, 4])
  expect(looped.peak).toBeGreaterThan(0.05)

  // Playback goes on from its place into bar 5, and returning to the loop keeps the range.
  await loopButton(page).click()
  await expect(loopButton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#loop-range')).toHaveClass('part off')
  await expect(position).toHaveText(/^05\./, { timeout: 4000 })
  await loopButton(page).click()
  await expect(page.locator('#loop-range')).toHaveClass('part')
  await page.locator('#stop').click()
  await expect(position).toHaveText('04.1.1')

  // The range is not part of the project.
  await expect(page.locator('#undo')).toBeDisabled()
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  expect(readFileSync(await (await pending).path(), 'utf8')).toBe(demo)
  await check()
})

test('the ends of the bracket drag, Escape leaves the range and a press without a move cues playback', async ({ page }) => {
  const check = await open(page)
  const { at, top, middle } = await ruler(page)
  await drag(page, [at(8) - 2, top], [at(6.1), top])
  await expect.poll(() => bracket(page)).toEqual([0, 6])
  // The divider beside the headers covers the first few pixels of bar 1.
  await drag(page, [at(0) + 7, top], [at(3.9), top])
  await expect.poll(() => bracket(page)).toEqual([4, 6])
  await expect(page.locator('#position')).toHaveText('05.1.1')
  // An end stops a bar short of the other one, or crosses it.
  await drag(page, [at(6) - 2, top], [at(4.1), top])
  await expect.poll(() => bracket(page)).toEqual([4, 5])
  await drag(page, [at(5) - 2, top], [at(2), top])
  await expect.poll(() => bracket(page)).toEqual([2, 4])
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop bars 3 to 4')

  await page.mouse.move(at(4) - 2, top)
  await page.mouse.down()
  await page.mouse.move(at(7), top, { steps: 3 })
  await expect.poll(() => bracket(page)).toEqual([2, 7])
  await page.keyboard.press('Escape')
  await expect.poll(() => bracket(page)).toEqual([2, 4])
  await page.mouse.up()

  await page.mouse.click(at(4) + 2, top)
  await expect(page.locator('#position')).toHaveText('05.1.1')
  await expect.poll(() => bracket(page)).toEqual([2, 4])
  // The rest of the ruler still seeks.
  await drag(page, [at(1), middle], [at(6) + 2, middle])
  await expect(page.locator('#position')).toHaveText('07.1.1')
  await expect.poll(() => bracket(page)).toEqual([2, 4])

  await drag(page, [at(2) + 2, top], [at(0), top])
  await drag(page, [at(4) - 2, top], [at(8), top])
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop the whole project')
  await expect(page.locator('#loop-range')).toHaveClass('')
  await check()
})

test('the ruler menu loops a bar, reaches further and goes back to the whole project', async ({ page }) => {
  const check = await open(page)
  const seek = page.locator('#seek')
  const menu = page.locator('.menu.context')
  const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
  const { at, middle } = await ruler(page)
  await page.mouse.click(at(2.5), middle, { button: 'right' })
  await expect(item('Loop the whole project')).toHaveCount(0)
  await item('Loop bar 3').click()
  await expect.poll(() => bracket(page)).toEqual([2, 3])

  // The keyboard opens the menu for the cue's bar.
  await page.mouse.click(at(4) + 2, middle)
  await expect(page.locator('#position')).toHaveText('05.1.1')
  await seek.press('Shift+F10')
  await expect(item('Loop bar 5')).toBeVisible()
  await item('Loop bars 3 to 5').press('Enter')
  await expect.poll(() => bracket(page)).toEqual([2, 5])
  await seek.press('Shift+F10')
  await expect(menu.getByRole('menuitem', { name: /^Loop bars/ })).toHaveCount(0)
  await item('Loop the whole project').press('Enter')
  await expect.poll(() => bracket(page)).toEqual([0, 8])
  await expect(page.locator('#arrange-status')).toHaveText('Loop the whole project')
  await check()
})

test('only the bars in the range sound', async ({ page }) => {
  const check = await open(page)
  // With the other tracks muted, an empty bar 2 between two full ones has to stay silent.
  await page.getByRole('button', { name: 'Solo Glass Keys' }).click()
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 2' }).click()
  await page.locator('#clear-bar').click()
  const { at, middle } = await ruler(page)
  await page.mouse.click(at(1.5), middle, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 2', exact: true }).click()
  await page.locator('#play').click()
  await expect(page.locator('#position')).not.toHaveText('02.1.1')
  const silent = await watch(page, 3000)
  expect(silent.bars).toEqual([2, 2])
  expect(silent.peak).toBe(0)
  // Another range while it plays starts at once and sounds again on every pass.
  await page.mouse.click(at(0.5), middle, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 1', exact: true }).click()
  await expect(page.locator('#position')).toHaveText(/^01\./)
  await page.waitForTimeout(2500)
  expect((await watch(page, 1500)).peak).toBeGreaterThan(0.05)
  await check()
})

test('a shorter project trims the range, and another project starts without one', async ({ page }) => {
  const check = await open(page)
  const { at, middle } = await ruler(page)
  await page.keyboard.down('Shift')
  await drag(page, [at(2.5), middle], [at(6.5), middle])
  await page.keyboard.up('Shift')
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop bars 3 to 7')
  await page.getByRole('combobox', { name: 'Project length' }).selectOption('4')
  await page.getByRole('dialog', { name: 'Remove bars 5–8?' }).getByRole('button', { name: 'Remove' }).click()
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop bars 3 to 4')
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'New project' }).click()
  await expect(loopButton(page)).toHaveAttribute('title', 'Loop the whole project')
  await expect(page.locator('#loop-range')).toHaveClass('')
  await check()
})

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

  test('a finger drags an end of the bracket', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium can drag a finger from a test.')
    const check = await open(page)
    const { at, top } = await ruler(page)
    const client = await page.context().newCDPSession(page)
    const touch = (type: string, x?: number) =>
      client.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: x === undefined ? [] : [{ x, y: top }] })
    await touch('touchStart', at(8) - 6)
    for (let line = 7.5; line >= 2; line -= 0.5) await touch('touchMove', at(line))
    await touch('touchEnd')
    await expect(loopButton(page)).toHaveAttribute('title', 'Loop bars 1 to 2')
    await expect.poll(() => bracket(page)).toEqual([0, 2])
    await check()
  })
})
