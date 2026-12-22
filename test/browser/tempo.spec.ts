import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const tempo = (page: Page) => page.getByRole('spinbutton', { name: 'Tempo in BPM' })

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => expect(errors).toEqual([])
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

/** Drags the tempo by some pixels, up or right for a positive number, and leaves the button down. */
async function drag(page: Page, up: number, right = 0) {
  const box = (await tempo(page).boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + right, y - up, { steps: 4 })
}

test('the tempo can be typed, stepped and undone, and stays after a reload', async ({ page }) => {
  const check = await open(page)
  await tempo(page).click()
  await expect(tempo(page)).toBeFocused()
  // The number is selected, so typing replaces it. A decimal comma works too.
  await page.keyboard.type('120,5')
  await page.keyboard.press('Enter')
  await expect(tempo(page)).toHaveValue('120.5')
  await expect(tempo(page)).not.toBeFocused()
  expect(await download(page)).toBe(demo.replace('setcpm(26)', 'setcpm(30.125)'))

  await tempo(page).focus()
  await page.keyboard.press('ArrowUp')
  await expect(tempo(page)).toHaveValue('121')
  await page.keyboard.press('Shift+ArrowDown')
  await expect(tempo(page)).toHaveValue('120.9')
  await page.keyboard.press('PageDown')
  await expect(tempo(page)).toHaveValue('111')
  await expect(tempo(page)).toHaveAttribute('aria-valuenow', '111')
  // Escape leaves what was typed out.
  await page.keyboard.type('99')
  await page.keyboard.press('Escape')
  await expect(tempo(page)).toHaveValue('111')
  await expect(page.locator('#length')).toHaveText('00:17.2')

  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.reload()
  await expect(tempo(page)).toHaveValue('111')
  await tempo(page).focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  // A run of changes is one undo step.
  await page.locator('#undo').click()
  await expect(tempo(page)).toHaveValue('111')
  await expect(page.locator('#undo')).toBeDisabled()
  await page.locator('#redo').click()
  await expect(tempo(page)).toHaveValue('113')

  await tempo(page).fill('300')
  await page.keyboard.press('Enter')
  await expect(page.locator('#error')).toHaveText('Use a tempo from 45 to 200 BPM.')
  await expect(tempo(page)).toHaveValue('113')
  check()
})

test('dragging changes the tempo of what plays, without a jump, and release writes it once', async ({ page }) => {
  // The position follows the audio clock. A page that stalls runs behind it, so the page's own time would not do.
  await page.addInitScript(() => {
    const clocks: AudioContext[] = []
    Object.assign(window, { clocks })
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        clocks.push(this)
      }
    }
  })
  const check = await open(page)
  // The step each time the position is written, with the time on the audio clock.
  await page.evaluate(() => {
    const places: [number, number][] = []
    Object.assign(window, { places })
    const position = document.getElementById('position')!
    const { clocks } = window as unknown as { clocks: AudioContext[] }
    new MutationObserver(() => {
      const [bar, beat, step] = position.textContent!.split('.').map(Number)
      const clock = clocks.find(context => context.state === 'running')
      if (clock) places.push([clock.currentTime, (bar - 1) * 16 + (beat - 1) * 4 + step - 1])
    }).observe(position, { childList: true, characterData: true, subtree: true })
  })
  const passed = (bars: number) => page.waitForFunction(steps =>
    ((window as unknown as { places: [number, number][] }).places.at(-1)?.[1] ?? 0) >= steps, bars * 16)
  await page.keyboard.press('Space')
  await passed(0.5)
  await drag(page, 0, 150)
  await expect(tempo(page)).toHaveValue('154')
  // The project keeps its tempo until the button goes up.
  await expect(page.locator('#undo')).toBeDisabled()
  await passed(2)
  await page.mouse.up()
  await expect(tempo(page)).toHaveValue('154')
  await expect(tempo(page)).not.toBeFocused()
  await passed(4)
  const places = await page.evaluate(() => (window as unknown as { places: [number, number][] }).places)
  // The playhead never goes back, and it never leaps further than the faster tempo goes in that time. The display
  // rounds down, so one step more than that can show.
  for (let i = 1; i < places.length; i++) {
    const [time, step] = places[i]
    const steps = step - places[i - 1][1]
    expect(steps, `step ${step}`).toBeGreaterThanOrEqual(0)
    expect(steps, `step ${step}`).toBeLessThanOrEqual((time - places[i - 1][0]) * 154 / 15 + 1.05)
  }
  // A bar at the new tempo takes 1.6 seconds, and 2.3 at the old one.
  const at = (step: number) => places.find(place => place[1] >= step)![0]
  expect(at(48) - at(32)).toBeGreaterThan(1.3)
  expect(at(48) - at(32)).toBeLessThan(1.9)
  await page.keyboard.press('Space')
  expect(await download(page)).toBe(demo.replace('setcpm(26)', 'setcpm(38.5)'))
  await page.locator('#undo').click()
  await expect(tempo(page)).toHaveValue('104')
  await expect(page.locator('#undo')).toBeDisabled()

  // A drag that comes back changes nothing.
  await drag(page, 15, 15)
  await expect(tempo(page)).toHaveValue('114')
  const box = (await tempo(page).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.up()
  await expect(tempo(page)).toHaveValue('104')
  await expect(page.locator('#undo')).toBeDisabled()
  check()
})

test('a Code draft and a take keep the tempo, and an applied change shows in Code', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Play live' }).click()
  const live = page.getByRole('dialog', { name: 'Play live' })
  await live.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await live.getByRole('button', { name: 'Close' }).click()
  await page.keyboard.press('r')
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true')
  await tempo(page).focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('#error')).toHaveText('Stop recording before you change the tempo.')
  await expect(tempo(page)).toHaveValue('104')
  await page.keyboard.press('Enter')
  await page.keyboard.press('r')
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false')

  await page.locator('#code-tab').click()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  await tempo(page).fill('96')
  await page.keyboard.press('Enter')
  await page.locator('#editor').hover()
  await expect(async () => {
    await page.mouse.wheel(0, -9000)
    await expect(page.locator('#editor .view-lines')).toContainText('setcpm(24)', { timeout: 500 })
  }).toPass({ timeout: 10_000 })
  await page.locator('#editor .view-line').last().click()
  await page.keyboard.insertText(' ')
  await expect(page.locator('#apply')).toBeEnabled()
  await tempo(page).fill('100')
  await page.keyboard.press('Enter')
  await expect(page.locator('#error')).toHaveText('Apply or revert the Code draft first.')
  await expect(tempo(page)).toHaveValue('96')
  check()
})
