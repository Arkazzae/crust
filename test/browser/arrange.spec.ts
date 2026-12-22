import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { readProject } from '../../src/project/read.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2
const pad = 3
const pluck = 4
const rests = '[' + Array(16).fill('~').join(' ') + ']'
const clip = (page: Page, track: string, bar: number) => page.getByRole('button', { name: `Cue ${track}, bar ${bar}` })
const key = (page: Page, step: number) => page.locator('#steps button').nth(step - 1)

function literal(text: string, track: number) {
  const { start, end } = readProject(text).tracks[track].literal
  return text.slice(start, end)
}
const bars = (text: string, track: number) => literal(text, track).match(/\[[^\]]*\]/g)!
// The demo writes single spaces between bars, so this rebuilds its exact formatting.
const withBars = (text: string, track: number, next: string[]) =>
  text.replace(literal(text, track), `"<${next.join(' ')}>"`)

function caret(text: string, offset: number) {
  const before = text.slice(0, offset)
  return `Ln ${before.split('\n').length}, Col ${offset - before.lastIndexOf('\n')}`
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.locator('#settings summary').click()
  await page.locator('#export').click()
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

test('step keys edit one token of the chosen bar while the loop keeps playing', async ({ page }) => {
  const check = await open(page)
  await clip(page, 'Glass Keys', 4).click()
  await expect(page.locator('#bar')).toHaveText('Bar 04')
  await expect(page.locator('#position')).toHaveText('04.1.1')
  await page.locator('#follow').click()
  await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#play').click()
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, g4')
  await key(page, 3).click()
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, rest')
  await key(page, 3).press('ArrowUp')
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, g#4')
  await key(page, 3).press('Shift+ArrowDown')
  await expect(key(page, 3)).toHaveAccessibleName('Step 3, g#3')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect(page.locator('#bar')).toHaveText('Bar 04')

  const edited = await download(page)
  const before = bars(demo, keys)
  const after = bars(edited, keys)
  expect(after[3]).toBe(before[3].replace(/^\[c4 e4 g4 /, '[c4 e4 g#3 '))
  expect(after.filter((bar, i) => bar !== before[i])).toHaveLength(1)
  expect(edited).toBe(withBars(demo, keys, after))

  await key(page, 3).focus()
  for (const label of ['Step 3, g#4', 'Step 3, rest', 'Step 3, g4']) {
    await page.keyboard.press('ControlOrMeta+z')
    await expect(key(page, 3)).toHaveAccessibleName(label)
  }
  await expect(page.locator('#undo')).toBeDisabled()

  // A vertical drag tunes with one undo step, whatever the number of moves.
  const box = (await key(page, 1).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30, { steps: 9 })
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, d#4')
  await expect(page.locator('#undo')).toBeDisabled()
  await page.mouse.up()
  await expect(page.locator('#undo')).toBeEnabled()
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, d#4')
  await page.locator('#undo').click()
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, c4')
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('clips move by drag, copy with Alt and answer to arrows, Delete and the clipboard', async ({ page }) => {
  const check = await open(page)
  const g = bars(demo, keys)
  const target = clip(page, 'Glass Keys', 5)
  await clip(page, 'Glass Keys', 2).dragTo(target)
  await expect(target).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('#position')).toHaveText('01.1.1')
  expect(bars(await download(page), keys)).toEqual([g[0], g[4], g[2], g[3], g[1], g[5], g[6], g[7]])
  await page.locator('#undo').click()

  await page.keyboard.down('Alt')
  await clip(page, 'Glass Keys', 2).dragTo(clip(page, 'Soft Pluck', 1))
  await page.keyboard.up('Alt')
  await expect(page.locator('#name')).toHaveText('Soft Pluck')
  expect(await download(page)).toBe(withBars(demo, pluck, [g[1], ...bars(demo, pluck).slice(1)]))
  await page.locator('#undo').click()
  await expect(page.locator('#name')).toHaveText('Glass Keys')
  await expect(page.locator('.lane [aria-current=true]')).toHaveAccessibleName('Cue Glass Keys, bar 2')

  await page.locator('.lane [aria-current=true]').focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(clip(page, 'Glass Keys', 3)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowLeft')
  await expect(clip(page, 'Cloud Pad', 2)).toBeFocused()
  await expect(page.locator('#name')).toHaveText('Cloud Pad')
  await expect(page.locator('#bar')).toHaveText('Bar 02')
  await page.keyboard.press('Delete')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ControlOrMeta+c')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ControlOrMeta+v')
  await expect(page.locator('#arrange-status')).toHaveText('Pasted Cloud Pad bar 1 to bar 3')
  await expect(page.locator('#position')).toHaveText('01.1.1')
  const p = bars(demo, pad)
  const text = await download(page)
  expect(text).toBe(withBars(withBars(demo, keys, [g[0], g[2], g[1], ...g.slice(3)]), pad,
    [p[0], rests, p[0], ...p.slice(3)]))
  for (let i = 0; i < 3; i++) await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await check()
})

test('a clip keeps the colour of its track under the pointer', async ({ page }) => {
  const check = await open(page)
  const [, second, third] = [1, 2, 3].map(bar => clip(page, 'Glass Keys', bar))
  const colour = (item: typeof second) => item.evaluate(element => getComputedStyle(element).backgroundColor)
  const rest = await colour(second)
  // The chosen clip away from the pointer shows the stronger tint a pointer brings.
  await third.click()
  await page.mouse.move(0, 0)
  await expect.poll(() => colour(third)).not.toBe(rest)
  const strong = await colour(third)
  await third.hover()
  await expect.poll(() => colour(third)).toBe(strong)
  await second.hover()
  await expect.poll(() => colour(second)).toBe(strong)
  await check()
})

test('Follow keeps the keys on the playing bar and zoom scrolls with it', async ({ page }) => {
  const check = await open(page)
  const arrangement = page.locator('#arrangement')
  await page.locator('#seek').press('End')
  await expect(page.locator('#bar')).toHaveText('Bar 08')
  await page.locator('#play').click()
  await expect(page.locator('#bar')).toHaveText('Bar 01')
  await page.locator('#bar-next').click()
  await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#next').click()
  await page.locator('#next').click()
  await expect(page.locator('#position')).toHaveText(/^0[3-5]\./)
  await expect(page.locator('#bar')).toHaveText('Bar 02')
  await page.locator('#follow').click()
  await expect(page.locator('#bar')).toHaveText(/^Bar 0[3-5]$/)

  await page.locator('#zoom-in').click()
  await page.locator('#zoom-in').click()
  await expect(page.locator('#zoom-fit')).toHaveText('4×')
  await expect(page.locator('#zoom-in')).toBeDisabled()
  expect(await arrangement.evaluate(el => el.scrollWidth > el.clientWidth * 2)).toBe(true)
  for (let i = 0; i < 3; i++) await page.locator('#next').click()
  await expect.poll(() => arrangement.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  const edge = (await arrangement.boundingBox())!.x
  expect((await page.locator('.track').first().boundingBox())!.x).toBeCloseTo(edge, 0)
  const cursor = (await page.locator('#cursor').boundingBox())!
  const view = (await arrangement.boundingBox())!
  expect(cursor.x).toBeGreaterThan(view.x)
  expect(cursor.x).toBeLessThan(view.x + view.width)
  await page.locator('#zoom-fit').click()
  await expect.poll(() => arrangement.evaluate(el => el.scrollLeft)).toBe(0)

  // A clip chosen during playback stays in the keys after the playhead moves on.
  await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'true')
  await clip(page, 'Glass Keys', 4).click()
  await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#next').click()
  await expect(page.locator('#position')).not.toHaveText(/^04\./)
  await expect(page.locator('#bar')).toHaveText('Bar 04')
  await key(page, 1).press('ArrowUp')
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, c#4')
  const after = bars(await download(page), keys)
  expect(after.map((bar, i) => bar === bars(demo, keys)[i])).toEqual([true, true, true, false, true, true, true, true])
  await page.locator('#follow').click()
  await expect(page.locator('#bar')).not.toHaveText('Bar 04')
  await page.locator('#stop').click()
  await check()
})

test('the piano roll edits the focused bar and a rule outside the grid opens in Code', async ({ page }) => {
  const check = await open(page)
  await page.locator('#roll-toggle').click()
  await expect(page.locator('#roll')).toBeVisible()
  await expect(page.locator('#devices')).toBeHidden()
  await expect(page.locator('#roll-bar')).toHaveText('Bar 01')
  const c4 = page.getByRole('button', { name: 'C4, step 1', exact: true })
  const a4 = page.getByRole('button', { name: 'A4, step 1', exact: true })
  await expect(c4).toHaveAttribute('aria-pressed', 'true')
  // Another pitch on the first step of a note adds a chord tone. A right-click takes a tone away.
  await a4.click()
  await expect(a4).toHaveAttribute('aria-pressed', 'true')
  await expect(c4).toHaveAttribute('aria-pressed', 'true')
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, chord c4 a4')
  await c4.click({ button: 'right' })
  await expect(c4).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(key(page, 1)).toHaveAccessibleName('Step 1, a4')
  await a4.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('button', { name: 'A4, step 2', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, chord e4 a4')
  await page.getByRole('button', { name: 'E4, step 2', exact: true }).click({ button: 'right' })
  await expect(key(page, 2)).toHaveAccessibleName('Step 2, a4')
  await page.locator('#roll-next').click()
  await expect(page.locator('#bar')).toHaveText('Bar 02')
  await expect(page.locator('#roll-bar')).toHaveText('Bar 02')
  const edited = await download(page)
  expect(bars(edited, keys)[0]).toBe(bars(demo, keys)[0].replace(/^\[c4 e4 /, '[a4 a4 '))

  // Edit in Code selects the bar on the step grid.
  await page.locator('#roll-code').click()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  const bar = readProject(edited).tracks[keys]
  const group = edited.indexOf(bars(edited, keys)[1], bar.literal.start)
  await expect(page.locator('#caret')).toHaveText(caret(edited, group + bars(edited, keys)[1].length))
  await page.locator('#studio-tab').click()

  const rule = 'note("<e4 [d4 c4]>/2").s("sawtooth")'
  const text = demo.replace(/note\("<\[~ e4[^"]*"\)\.s\("sawtooth"\)/, rule)
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Rule.strudel', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(page.locator('#title')).toHaveText('Glass Prelude')
  await page.getByRole('button', { name: 'Cloud Pad', exact: true }).click()
  await expect(page.locator('#rule')).toBeVisible()
  await expect(page.locator('#steps')).toBeHidden()
  await expect(page.locator('#rule code')).toHaveText('"<e4 [d4 c4]>/2"')
  await expect(page.locator('#roll-hint')).toHaveText('Rule outside the step grid')
  await expect(page.locator('#piano button')).toHaveCount(0)
  await expect(page.locator('#piano .notes i:not(.playhead)')).not.toHaveCount(0)
  await expect(page.locator('#copy-bar')).toBeDisabled()
  await expect(page.locator('#clear-bar')).toBeDisabled()
  await clip(page, 'Cloud Pad', 1).focus()
  await page.keyboard.press('Delete')
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('#undo')).toBeDisabled()

  // Edits on other tracks leave the rule exactly as written.
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()
  await page.locator('#clear-bar').click()
  expect(await download(page)).toBe(withBars(text, keys, [rests, ...bars(text, keys).slice(1)]))
  await page.getByRole('button', { name: 'Cloud Pad', exact: true }).click()
  await page.locator('#rule').click()
  await expect(page.locator('#code')).toBeVisible()
  const pad = readProject(text).tracks[3].literal
  await expect(page.locator('#caret')).toHaveText(caret(text, pad.end))
  await check()
})

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } })

  test('taps edit steps and the arranger tools fit small screens', async ({ page }) => {
    const check = await open(page)
    for (const [width, height] of [[320, 640], [375, 812], [390, 844], [768, 1024]]) {
      await page.setViewportSize({ width, height })
      const fits = () => page.evaluate(() => {
        const toolbar = document.querySelector('.toolbar')!
        const last = document.querySelector('#zoom-in')!.getBoundingClientRect()
        return document.body.scrollWidth - innerWidth === 0 && toolbar.scrollWidth <= toolbar.clientWidth
          && last.right <= innerWidth && last.width >= 20
      })
      await expect.poll(fits, `${width} px`).toBe(true)
    }
    await page.setViewportSize({ width: 375, height: 812 })
    await clip(page, 'Glass Keys', 2).tap()
    await key(page, 1).tap()
    await expect(key(page, 1)).toHaveAccessibleName('Step 1, rest')
    await page.locator('#copy-bar').tap()
    await clip(page, 'Glass Keys', 3).tap()
    await expect(page.locator('#bar')).toHaveText('Bar 03')
    await page.locator('#paste-bar').tap()
    await expect(key(page, 1)).toHaveAccessibleName('Step 1, rest')
    await expect(key(page, 2)).toHaveAccessibleName('Step 2, d4')
    await page.locator('#roll-toggle').tap()
    await expect(page.locator('#roll')).toBeVisible()
    await page.getByRole('button', { name: 'C4, step 1', exact: true }).tap()
    await expect(key(page, 1)).toHaveAccessibleName('Step 1, c4')
    await check()
  })
})
