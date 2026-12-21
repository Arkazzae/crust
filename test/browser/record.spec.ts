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

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

/** The steps of one bar of a track, from a saved file. */
function bar(text: string, track: string, index = 0) {
  const notes = text.split(`// ${track}\n`)[1].match(/note\("<(.*?)>"\)/)![1]
  return notes.match(/\[[^[\]]*(?:\[[^\]]*\][^[\]]*)*\]/g)![index].slice(1, -1).trim().split(/\s+(?![^[]*\])/)
}

async function computerKeys(page: Page, mode: 'Replace what the playhead passes' | 'Overdub: keep them and add the take') {
  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await dialog.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await dialog.getByRole('radio', { name: mode }).check()
  await dialog.getByRole('button', { name: 'Close' }).click()
}

// The take starts after a bar of clicks, which the position shows as a count. Only the clicks sound in that bar, so
// the meter, read on every frame, moves with them alone. Returns the loudest reading and the position after it.
async function countIn(page: Page) {
  await expect(page.locator('#position')).toHaveText(/^Count [1-4]$/)
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true')
  return page.evaluate(() => new Promise<{ peak: number, after: string }>(resolve => {
    let peak = 0
    const meter = document.querySelector('.meter i')!
    const position = document.getElementById('position')!
    const frame = () => {
      const text = position.textContent ?? ''
      if (!text.startsWith('Count')) return resolve({ peak, after: text })
      peak = Math.max(peak, new DOMMatrix(getComputedStyle(meter).transform).a)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }))
}

test('a take records played notes on the grid after a count-in, and one undo removes it', async ({ page }) => {
  const check = await open(page)
  await computerKeys(page, 'Replace what the playhead passes')
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 1' }).click()
  await page.keyboard.press('r')
  const counted = await countIn(page)
  expect(counted.peak).toBeGreaterThan(0.05)
  expect(counted.after).toMatch(/^01\.1\./)
  await page.keyboard.down('a')
  await page.waitForTimeout(400)
  await page.keyboard.up('a')
  await page.waitForTimeout(300)
  await page.keyboard.press('r')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Sub Bass.')

  const text = await download(page)
  const steps = bar(text, 'Sub Bass')
  const start = steps.indexOf('c4')
  // The key went down early in the bar and lasted about three steps at 104 BPM.
  expect(start).toBeGreaterThanOrEqual(0)
  expect(start).toBeLessThan(6)
  expect(steps.slice(start + 1).filter(step => step === '_').length).toBeGreaterThanOrEqual(1)
  expect(steps.filter(step => step !== '~' && step !== '_')).toEqual(['c4'])
  // Only that bar changed.
  for (let i = 1; i < 8; i++) expect(bar(text, 'Sub Bass', i)).toEqual(bar(demo, 'Sub Bass', i))
  expect(text.replace(/\/\/ Sub Bass[\s\S]*?\.orbit\(1\)/, '')).toBe(demo.replace(/\/\/ Sub Bass[\s\S]*?\.orbit\(1\)/, ''))

  await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('replace clears only the steps the playhead passed, and overdub keeps every note', async ({ page }) => {
  const check = await open(page)
  await computerKeys(page, 'Replace what the playhead passes')
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 1' }).click()
  await page.keyboard.press('r')
  await countIn(page)
  await page.keyboard.press('k')
  await page.waitForTimeout(200)
  // Space stops a take as well as playback.
  await page.keyboard.press('Space')
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Glass Keys.')
  let steps = bar(await download(page), 'Glass Keys')
  const original = bar(demo, 'Glass Keys')
  expect(steps.filter(step => step !== '~' && step !== '_')).toContain('c5')
  // The playhead stopped early in the bar, so its second half is as it was.
  expect(steps.slice(10)).toEqual(original.slice(10))
  expect(steps.slice(0, 2)).not.toEqual(original.slice(0, 2))
  await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()

  await computerKeys(page, 'Overdub: keep them and add the take')
  await page.keyboard.press('r')
  await countIn(page)
  await page.keyboard.press('s')
  await page.waitForTimeout(200)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toContainText('Recorded 1 note on Glass Keys.')
  steps = bar(await download(page), 'Glass Keys')
  // Every note of the bar still plays, and the d4 joined one of them as a chord.
  original.forEach((token, i) => expect(steps[i]).toContain(token))
  expect(steps.some(step => step.startsWith('[') && step.includes('d4'))).toBe(true)
  await page.locator('#undo').click()
  expect(await download(page)).toBe(demo)
  await check()
})

test('a take goes round the chosen bars, starts in them and writes only there, in one undo step', async ({ page }) => {
  const check = await open(page)
  await computerKeys(page, 'Overdub: keep them and add the take')
  const ruler = (await page.locator('#seek').boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * 2.5 / 8, ruler.y + ruler.height * 0.7, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 3', exact: true }).click()
  // Looking at another clip moves the cue there. The take still starts in the range.
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 1' }).click()
  await expect(page.locator('#position')).toHaveText('01.1.1')
  await page.keyboard.press('r')
  expect((await countIn(page)).after).toMatch(/^03\.1\./)
  await page.keyboard.press('s')
  // Checked on every frame, because the next key has to go down early in its beat.
  const reach = (text: string) => page.waitForFunction(start => document.getElementById('position')!.textContent!.startsWith(start), text)
  await reach('03.4.')
  // The second pass over the same bar.
  await reach('03.2.1')
  await page.keyboard.press('f')
  await page.waitForTimeout(200)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toContainText('Recorded 2 notes on Glass Keys.')
  const text = await download(page)
  const steps = bar(text, 'Glass Keys', 2)
  const original = bar(demo, 'Glass Keys', 2)
  // The keys play in the octave the Live panel shows, so a chord names the added d and f.
  original.forEach((token, i) => expect(steps[i]).toContain(token))
  const added = steps.flatMap((step, i) => step === original[i] ? [] : [[Math.floor(i / 4), step]])
  expect(added).toHaveLength(2)
  expect(added[0]).toEqual([0, expect.stringContaining('d4')])
  expect(added[1]).toEqual([1, expect.stringContaining('f4')])
  for (const i of [0, 1, 3, 4, 5, 6, 7]) expect(bar(text, 'Glass Keys', i)).toEqual(bar(demo, 'Glass Keys', i))
  await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('an overdub plays each pass back in the next one, before anything is written', async ({ page }) => {
  const check = await open(page)
  // Only the take can sound: the other tracks are muted, bar 2 is empty and the click stops after the count-in.
  await page.getByRole('button', { name: 'Solo Sub Bass' }).click()
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.locator('#clear-bar').click()
  const before = await download(page)
  await computerKeys(page, 'Overdub: keep them and add the take')
  await page.getByRole('button', { name: 'Play live' }).click()
  await page.getByRole('dialog', { name: 'Play live' }).locator('#record-click').uncheck()
  await page.getByRole('dialog', { name: 'Play live' }).getByRole('button', { name: 'Close' }).click()
  const ruler = (await page.locator('#seek').boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * 1.5 / 8, ruler.y + ruler.height * 0.7, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 2', exact: true }).click()
  await page.keyboard.press('r')
  await countIn(page)
  // The loudest meter reading in every beat of three passes, read on each frame.
  const beats = page.evaluate(() => new Promise<number[][]>(resolve => {
    const passes: number[][] = [[0, 0, 0, 0]]
    let last = 0
    const meter = document.querySelector('.meter i')!
    const position = document.getElementById('position')!
    const frame = () => {
      const beat = Number(position.textContent!.split('.')[1]) - 1
      if (beat < last) passes.push([0, 0, 0, 0])
      last = beat
      if (passes.length > 3) return resolve(passes.slice(0, 3))
      const now = passes.at(-1)!
      now[beat] = Math.max(now[beat], new DOMMatrix(getComputedStyle(meter).transform).a)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }))
  await page.waitForFunction(() => document.getElementById('position')!.textContent!.startsWith('02.2.'))
  await page.keyboard.press('a')
  const [played, first, second] = await beats
  // The note, then silence to the end of the bar, so what follows is not its echo.
  expect(played[1]).toBeGreaterThan(0.05)
  expect(played[3]).toBe(0)
  for (const pass of [first, second]) {
    expect(pass[0]).toBe(0)
    expect(pass[1]).toBeGreaterThan(0.05)
    expect(pass[3]).toBe(0)
  }
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // Nothing is written until the take ends, and then it is one undo step.
  await expect(page.locator('.lane button[data-track="1"][data-bar="1"]')).not.toHaveClass(/filled/)
  await page.keyboard.press('r')
  await expect(page.locator('.lane button[data-track="1"][data-bar="1"]')).toHaveClass(/filled/)
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Sub Bass.')
  const after = await download(page)
  expect(bar(after, 'Sub Bass', 1).filter(step => step !== '~' && step !== '_')).toEqual(['c4'])
  await page.locator('#undo').click()
  expect(await download(page)).toBe(before)
  await check()
})

test('a take stopped before playback starts changes nothing, however long the audio takes to start', async ({ page }) => {
  // Starting audio can take a while, as after an export. Playback has run before, so an old timing exists.
  await page.addInitScript(() => {
    const resume = AudioContext.prototype.resume
    AudioContext.prototype.resume = async function (this: AudioContext) {
      if ((window as unknown as { slow?: boolean }).slow) await new Promise(resolve => setTimeout(resolve, 800))
      return resume.call(this)
    }
  })
  const check = await open(page)
  await computerKeys(page, 'Replace what the playhead passes')
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 1' }).click()
  await page.keyboard.press('Space')
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 1' }).click()
  await page.waitForTimeout(1500)
  await page.evaluate(() => { (window as unknown as { slow: boolean }).slow = true })
  await page.keyboard.press('r')
  await page.waitForTimeout(100)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toHaveText('Recording stopped during the count-in, so nothing changed.')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('Escape in the count-in stops without a take, and recording needs something to play', async ({ page }) => {
  const check = await open(page)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toHaveText('Turn on the computer keys or connect a MIDI device under Live, in the footer, to record.')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')

  await computerKeys(page, 'Replace what the playhead passes')
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await expect(page.locator('#position')).toHaveText(/^Count [1-4]$/)
  await page.keyboard.press('Escape')
  await expect(page.locator('#live-hint-text')).toHaveText('Recording stopped during the count-in, so nothing changed.')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await expect(page.locator('#position')).toHaveText('01.1.1')
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})
