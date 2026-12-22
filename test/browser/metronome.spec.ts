import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

// One dry, low synth over eight bars, at 120 beats a minute. Two renders of it are the same to the last bit.
const bass = `// Low
setcpm(30)
stack(
  // Bass
  note("<${Array(8).fill('[c2 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]').join(' ')}>").s("sine").decay(0.1).sustain(0).gain(0.5)
)
`
const beat = 60 / 120

type Click = { time: number, hz: number }
type Heard = { clicks: Click[], late: number }

/** Opens the low project and notes every high tone the page schedules, by the time it starts: only the clicks. */
async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const heard: Heard = { clicks: [], late: 0 }
    Object.assign(window, { heard })
    const { log } = console
    console.log = (...args) => {
      if (String(args[0]).includes('skip query: too late')) heard.late++
      log(...args)
    }
    const { prototype } = AudioScheduledSourceNode
    const start = prototype.start
    prototype.start = function (when = 0) {
      if (this instanceof OscillatorNode && this.context instanceof AudioContext && this.frequency.value > 700) {
        heard.clicks.push({ time: when, hz: Math.round(this.frequency.value) })
      }
      return start.call(this, when)
    }
  })
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Low.strudel', mimeType: 'text/plain', buffer: Buffer.from(bass) })
  await expect(page.locator('#title')).toHaveText('Low')
  return () => expect(errors).toEqual([])
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: Heard }).heard)
const forget = (page: Page) => page.evaluate(() => { Object.assign((window as unknown as { heard: Heard }).heard, { clicks: [], late: 0 }) })
const metronome = (page: Page) => page.getByRole('button', { name: 'Metronome', exact: true })
const count = async (page: Page) => (await heard(page)).clicks.length

/** One click on each beat, the first of every bar higher. Needs four clicks, since playback can start on any beat. */
function expectBeats({ clicks, late }: Heard) {
  const first = clicks.findIndex(click => click.hz === 1047)
  expect(first).toBeGreaterThanOrEqual(0)
  const beats = clicks.map(click => (click.time - clicks[first].time) / beat)
  beats.forEach((at, i) => {
    expect(at, `click ${i}`).toBeCloseTo(Math.round(at), 2)
    expect(clicks[i].hz, `click ${i}`).toBe(Math.round(at) % 4 ? 784 : 1047)
    // The slower engines can stall for a moment. Strudel's scheduler leaves out what is late by then, and says so.
    if (!late || test.info().project.name === 'chromium') expect(Math.round(at), `click ${i}`).toBe(i - first)
  })
  expect(new Set(beats.map(Math.round)).size).toBe(clicks.length)
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

test('the metronome clicks on every beat while the project plays, and comes back after a reload', async ({ page }) => {
  const check = await open(page)
  await page.keyboard.press('Space')
  await expect(page.locator('#position')).toHaveText(/^01\.[23]/)
  expect(await count(page)).toBe(0)

  // It joins playback on the next beat, without starting it again.
  await metronome(page).click()
  await expect(metronome(page)).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => count(page)).toBeGreaterThan(5)
  expectBeats(await heard(page))
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect(page.locator('#position')).not.toHaveText(/^01\.1/)

  await page.keyboard.press('o')
  await expect(metronome(page)).toHaveAttribute('aria-pressed', 'false')
  await forget(page)
  const position = await page.locator('#position').innerText()
  await expect(page.locator('#position')).not.toHaveText(position.slice(0, 4), { timeout: 5000 })
  await page.waitForTimeout(beat * 2000)
  expect(await count(page)).toBe(0)
  await page.keyboard.press('Space')

  await page.keyboard.press('o')
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  expect(await download(page)).toBe(bass)
  await page.reload()
  await expect(metronome(page)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Space')
  await expect.poll(() => count(page)).toBeGreaterThan(4)
  expectBeats(await heard(page))
  check()
})

test('the metronome keeps the beat round a loop and after a seek', async ({ page }) => {
  const check = await open(page)
  await metronome(page).click()
  const ruler = (await page.locator('#seek').boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * 2.5 / 8, ruler.y + ruler.height * 0.7, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 3', exact: true }).click()
  await page.keyboard.press('Space')
  // Round the one-bar loop at least once.
  await expect.poll(() => count(page), { timeout: 15_000 }).toBeGreaterThan(6)
  expectBeats(await heard(page))

  await page.getByRole('button', { name: 'Cue Bass, bar 6' }).click()
  await forget(page)
  await expect.poll(() => count(page)).toBeGreaterThan(4)
  expectBeats(await heard(page))
  check()
})

test('the metronome clicks through a take, whatever the take asks for, and stays on after it', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Play live' }).click()
  const live = page.getByRole('dialog', { name: 'Settings' })
  await live.getByRole('checkbox', { name: /computer keys/i }).check()
  await live.getByRole('tab', { name: 'Recording' }).click()
  await live.getByRole('checkbox', { name: 'Click on every beat while recording' }).uncheck()
  await live.getByRole('button', { name: 'Close' }).click()
  // O plays a note while the computer keys do, so the button switches it on.
  await metronome(page).click()

  await page.keyboard.press('r')
  await expect(page.locator('#position')).toHaveText(/^01\.[23]/, { timeout: 15_000 })
  const take = await heard(page)
  // Four in the count-in, and on into the take.
  expect(take.clicks.length).toBeGreaterThan(4)
  expectBeats(take)
  await page.keyboard.press('r')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(metronome(page)).toHaveAttribute('aria-pressed', 'true')

  await forget(page)
  await page.keyboard.press('Space')
  await expect.poll(() => count(page)).toBeGreaterThan(4)
  expectBeats(await heard(page))
  check()
})

test('an export never holds the metronome', async ({ page }) => {
  const check = await open(page)
  async function render() {
    await page.locator('#settings summary').click()
    await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
    await dialog.getByLabel('Tail (seconds)').fill('0')
    const saved = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Export', exact: true }).click()
    const bytes = readFileSync(await (await saved).path())
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    return bytes
  }
  const plain = await render()
  await metronome(page).click()
  // Playing first, so the click is part of what the output plays when the export takes over.
  await page.keyboard.press('Space')
  await expect.poll(() => count(page)).toBeGreaterThan(0)
  const clicking = await render()
  expect(clicking.length).toBeGreaterThan(100_000)
  expect(clicking.equals(plain)).toBe(true)
  check()
})

test('a page that keeps stalling loses no beat', async ({ page }) => {
  const check = await open(page)
  await metronome(page).click()
  await page.keyboard.press('Space')
  await expect.poll(() => count(page)).toBeGreaterThan(0)
  // Hold the page for a quarter of a second, again and again, as Firefox does on a busy machine. The machine running
  // the test can add stalls of its own. Playback rides out 0.4 seconds, so a round with a longer one starts again.
  let round: Heard & { longest: number }
  await expect(async () => {
    round = await page.evaluate(async () => {
      const { heard } = window as unknown as { heard: Heard }
      Object.assign(heard, { clicks: [], late: 0 })
      let longest = 0
      let last = performance.now()
      const beat = setInterval(() => {
        const now = performance.now()
        longest = Math.max(longest, now - last)
        last = now
      }, 10)
      for (let i = 0; i < 8; i++) {
        const until = performance.now() + 250
        while (performance.now() < until);
        await new Promise(resolve => setTimeout(resolve, 230))
      }
      clearInterval(beat)
      return { ...heard, longest }
    })
    expect(round.longest).toBeLessThan(400)
  }).toPass({ timeout: 25_000 })
  expect(round!.late).toBe(0)
  expect(round!.clicks.length).toBeGreaterThan(5)
  expectBeats(round!)
  check()
})
