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
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await dialog.getByRole('tab', { name: 'Recording' }).click()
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

/** Loop one bar of a track that plays alone, and record into it with clicks only in the count-in. */
async function recordBar(page: Page, track: string, index: number, mode: Parameters<typeof computerKeys>[1]) {
  await page.getByRole('button', { name: `Solo ${track}` }).click()
  await computerKeys(page, mode)
  await page.getByRole('button', { name: 'Play live' }).click()
  await page.locator('#recording-tab').click()
  await page.locator('#record-click').uncheck()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  const ruler = (await page.locator('#seek').boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * (index + 0.5) / 8, ruler.y + ruler.height * 0.7, { button: 'right' })
  await page.getByRole('menuitem', { name: `Loop bar ${index + 1}`, exact: true }).click()
  await page.keyboard.press('r')
  await countIn(page)
}

/** Wait for a position, checked on every frame. */
const reach = (page: Page, start: string) =>
  page.waitForFunction(text => document.getElementById('position')!.textContent!.startsWith(text), start)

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
  // Neither key plays a note this bar already has, so each one changes the step it lands on.
  await page.keyboard.press('a')
  // Checked on every frame, because the next key has to go down early in its beat.
  await reach(page, '03.4.')
  // The second pass over the same bar.
  await reach(page, '03.2.1')
  await page.keyboard.press('f')
  await page.waitForTimeout(200)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toContainText('Recorded 2 notes on Glass Keys.')
  const text = await download(page)
  const steps = bar(text, 'Glass Keys', 2)
  const original = bar(demo, 'Glass Keys', 2)
  // The keys play in the octave the Live panel shows, so a chord names the added c and f.
  original.forEach((token, i) => expect(steps[i]).toContain(token))
  const added = steps.flatMap((step, i) => step === original[i] ? [] : [[Math.floor(i / 4), step]])
  expect(added).toHaveLength(2)
  expect(added[0]).toEqual([0, expect.stringContaining('c4')])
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
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.locator('#clear-bar').click()
  const before = await download(page)
  await recordBar(page, 'Sub Bass', 1, 'Overdub: keep them and add the take')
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
  await reach(page, '02.2.')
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
  expect(await download(page)).toBe(before)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Sub Bass.')
  const after = await download(page)
  expect(bar(after, 'Sub Bass', 1).filter(step => step !== '~' && step !== '_')).toEqual(['c4'])
  await page.locator('#undo').click()
  expect(await download(page)).toBe(before)
  await check()
})

test('a take shows on the clip, the keys and the piano roll while it records, and editing it writes it first', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.locator('#clear-bar').click()
  await page.getByRole('button', { name: 'Piano roll' }).click()
  const before = await download(page)
  const clip = page.locator('.lane button[data-track="1"][data-bar="1"]')
  const steps = page.locator('#steps button')
  const blocks = page.locator('#piano .notes i:not(.playhead)')
  await expect(clip).not.toHaveClass(/filled/)
  await expect(blocks).toHaveCount(0)
  await recordBar(page, 'Sub Bass', 1, 'Overdub: keep them and add the take')

  await reach(page, '02.2.1')
  await page.keyboard.down('a')
  // The note is there while the key is still down, and grows with it.
  await expect(clip).toHaveClass(/filled/)
  await expect(page.locator('#steps button.hold.taken')).not.toHaveCount(0)
  await page.keyboard.up('a')
  await expect(blocks).toHaveCount(1)
  await expect(blocks).toHaveClass('taken')
  const shown = await steps.evaluateAll(keys => keys.map(key => key.getAttribute('aria-label')))
  const start = shown.findIndex(label => label!.endsWith(', c4'))
  expect(start).toBeGreaterThanOrEqual(4)
  expect(start).toBeLessThan(8)
  await expect(page.locator('#piano').getByRole('button', { name: `C4, step ${start + 1}`, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await download(page)).toBe(before)

  // The next pass adds to it. Then a click on the first note takes it out of what is on show.
  await reach(page, '02.4.1')
  await page.keyboard.press('d')
  await expect(blocks).toHaveCount(2)
  await steps.nth(start).click()
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 2 notes on Sub Bass.')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect(steps.nth(start)).toHaveAccessibleName(`Step ${start + 1}, rest`)
  await expect(page.locator('.taken')).toHaveCount(0)
  const left = bar(await download(page), 'Sub Bass', 1)
  expect(left.filter(step => step !== '~' && step !== '_')).toEqual(['e4'])
  // The edit and the take are two undo steps, and the first brings back what the take showed.
  await page.locator('#undo').click()
  await expect(steps.nth(start)).toHaveAccessibleName(shown[start]!)
  await page.locator('#undo').click()
  expect(await download(page)).toBe(before)
  await check()
})

test('changing the grid of a track that shows a take writes the take first', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.locator('#clear-bar').click()
  await recordBar(page, 'Sub Bass', 1, 'Overdub: keep them and add the take')
  await reach(page, '02.2.1')
  await page.keyboard.press('a')
  await expect(page.locator('#steps button.taken')).not.toHaveCount(0)
  // The Inspector counts what is on show too.
  await expect(page.locator('#step-count')).toHaveText(/^[1-9]\d* \/ 16$/)
  await page.locator('#resolution').selectOption('32')
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Sub Bass.')
  const steps = bar(await download(page), 'Sub Bass', 1)
  expect(steps).toHaveLength(32)
  expect(steps.filter(step => step === 'c4')).toHaveLength(1)
  await check()
})

test('opening the export dialog writes a take first, so the file has the notes on show', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Cue Sub Bass, bar 2' }).click()
  await page.locator('#clear-bar').click()
  await recordBar(page, 'Sub Bass', 1, 'Overdub: keep them and add the take')
  await reach(page, '02.2.1')
  await page.keyboard.press('a')
  await expect(page.locator('#steps button.taken')).not.toHaveCount(0)
  await page.locator('#settings summary').click()
  await page.locator('#export-audio').click()
  await expect(page.getByRole('dialog', { name: 'Export audio or MIDI' })).toBeVisible()
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 note on Sub Bass.')
  await expect(page.locator('#steps button.taken')).toHaveCount(0)
  await expect(page.locator('.lane button[data-track="1"][data-bar="1"]')).toHaveClass(/filled/)
  await check()
})

test('replacing clears each step on show as the playhead gets there, and keeps the old notes silent', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Cue Glass Keys, bar 1' }).click()
  const steps = page.locator('#steps button')
  await recordBar(page, 'Glass Keys', 0, 'Replace what the playhead passes')
  // Over a pass and a half with no key down: the loudest reading, and how the bar looked halfway through the first.
  const seen = await page.evaluate(() => new Promise<{ peak: number, half: boolean[] }>(resolve => {
    let peak = 0
    let half: boolean[] | undefined
    let passes = 0
    let last = 0
    const meter = document.querySelector('.meter i')!
    const position = document.getElementById('position')!
    const frame = () => {
      const beat = Number(position.textContent!.split('.')[1])
      if (beat < last) passes++
      last = beat
      peak = Math.max(peak, new DOMMatrix(getComputedStyle(meter).transform).a)
      if (beat === 3) half ??= [...document.querySelectorAll('#steps button')].map(key => key.classList.contains('rest'))
      if (passes && beat === 3) resolve({ peak, half: half! })
      else requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }))
  expect(seen.peak).toBe(0)
  expect(seen.half.slice(0, 8)).toEqual(Array(8).fill(true))
  expect(seen.half.slice(10)).toEqual(Array(6).fill(false))
  await expect(page.locator('#steps button:not(.rest)')).toHaveCount(0)
  expect(await download(page)).toBe(demo)
  await page.keyboard.press('r')
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 0 notes on Glass Keys.')
  expect(bar(await download(page), 'Glass Keys').every(step => step === '~')).toBe(true)
  await page.locator('#undo').click()
  await expect(steps.first()).toHaveAccessibleName('Step 1, c4')
  expect(await download(page)).toBe(demo)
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

test('Escape stops a take while audio is still starting', async ({ page }) => {
  // The first playback waits for the browser to start audio, which here takes until the test says so.
  await page.addInitScript(() => {
    const resume = AudioContext.prototype.resume
    const ready = new Promise(resolve => { (window as unknown as { start: typeof resolve }).start = resolve })
    AudioContext.prototype.resume = async function () {
      await ready
      return resume.call(this)
    }
  })
  const check = await open(page)
  await computerKeys(page, 'Replace what the playhead passes')
  const record = page.getByRole('button', { name: 'Record', exact: true })
  await record.click()
  await expect(record).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(record).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#live-hint-text')).toHaveText('Recording stopped during the count-in, so nothing changed.')
  await page.evaluate(() => (window as unknown as { start(): void }).start())
  await page.waitForTimeout(500)
  await expect(page.locator('#position')).toHaveText('01.1.1')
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
