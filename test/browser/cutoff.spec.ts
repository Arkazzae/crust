import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const original = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const dial = (page: Page) => page.getByRole('slider', { name: 'Prism Cutoff' })
const input = (page: Page) => page.getByRole('spinbutton', { name: 'Cutoff in Hz' })

async function download(page: Page, shortcut = false) {
  const pending = page.waitForEvent('download')
  if (shortcut) {
    await page.keyboard.press('ControlOrMeta+s')
  } else {
    await page.locator('#settings summary').click()
    await page.getByRole('button', { name: 'Export .strudel' }).click()
  }
  const file = await pending
  expect(file.suggestedFilename()).toBe('Glass Prelude.strudel')
  return readFileSync(await file.path(), 'utf8')
}

async function startDrag(page: Page) {
  const box = (await dial(page).boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 28, { steps: 14 })
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expect(dial(page)).toHaveAttribute('aria-valuenow', '3400')
})

test('drag auditions, release commits once, Escape and capture loss restore the sound', async ({ page }) => {
  await page.locator('#play').click()
  await startDrag(page)
  const value = await dial(page).getAttribute('aria-valuenow')
  expect(Number(value)).toBeGreaterThan(3400)
  await expect(page.locator('#expression')).toContainText(`.lpf(${value})`)
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  await page.mouse.up()
  await expect(page.locator('#undo')).toBeEnabled()
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await page.locator('#undo').click()
  await expect(input(page)).toHaveValue('3400')
  await expect(page.locator('#undo')).toBeDisabled()
  await startDrag(page)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(input(page)).toHaveValue('3400')
  // The mouse has another pointer id in each browser.
  await dial(page).evaluate(element => element.addEventListener('gotpointercapture', event => {
    element.dataset.pointer = String((event as PointerEvent).pointerId)
  }, { once: true }))
  await startDrag(page)
  await dial(page).evaluate(element => element.releasePointerCapture(Number(element.dataset.pointer)))
  await page.mouse.up()
  await expect(input(page)).toHaveValue('3400')
  await expect(page.locator('#redo')).toBeEnabled()
  await page.locator('#redo').click()
  await expect(input(page)).toHaveValue(value!)
  await expect(page.locator('#error')).toBeHidden()
})

test('keys, direct entry and export preserve every other character of Strudel', async ({ page }) => {
  await dial(page).press('ArrowDown')
  await expect(input(page)).toHaveValue('3030')
  await dial(page).press('Shift+ArrowUp')
  await expect(input(page)).toHaveValue('3031')
  await dial(page).press('Home')
  await expect(input(page)).toHaveValue('160')
  await dial(page).press('End')
  await expect(input(page)).toHaveValue('16000')
  await input(page).fill('1200')
  await input(page).press('Enter')
  await expect(dial(page)).toHaveAttribute('aria-valuetext', '1200 Hz')
  await page.getByRole('button', { name: 'Solo Glass Keys' }).click()
  expect(await download(page)).toBe(original.replace('.lpf(3400)', '.lpf(1200)'))
  await page.keyboard.press('ControlOrMeta+z')
  await expect(input(page)).toHaveValue('16000')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(input(page)).toHaveValue('1200')
  await dial(page).dblclick()
  await expect(input(page)).toHaveValue('3400')
  expect(await download(page, true)).toBe(original)
})

test('history follows edits across tracks without moving playback or resetting monitoring', async ({ page }) => {
  await page.getByRole('button', { name: 'Cue Cloud Pad, bar 5' }).click()
  await input(page).fill('990')
  await input(page).press('Enter')
  await page.getByRole('button', { name: 'Mute Sub Bass' }).click()
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()
  await input(page).fill('99999')
  await input(page).press('Escape')
  await expect(input(page)).toHaveValue('3400')
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('#name')).toHaveText('Cloud Pad')
  await expect(input(page)).toHaveValue('1280')
  await expect(page.locator('#position')).toHaveText('05.1.1')
  await expect(page.getByRole('button', { name: 'Mute Sub Bass' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+y')
  expect(await download(page)).toBe(original.replace('.lpf(1280)', '.lpf(990)'))
})

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })
  test('a touch drag commits once and a cancelled gesture leaves no change', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium can drag a finger from a test.')
    const box = (await dial(page).boundingBox())!
    const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const client = await page.context().newCDPSession(page)
    const undo = page.getByRole('button', { name: 'Undo' })
    // Give each drag a half-second on the input clock. A fast synthetic flick
    // can swallow the following tap on Linux even when scrolling is disabled.
    const start = Date.now() / 1000 - 2
    for (const type of ['touchCancel', 'touchEnd'] as const) {
      const down = type === 'touchCancel' ? start : start + 1
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [finger], timestamp: down,
      })
      // Chromium can coalesce moves. Wait for each preview before lifting the finger.
      for (const [time, distance, hz] of [[0.1, 12, '4914'], [0.2, 24, '7104'], [0.3, 35, '9957']] as const) {
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ ...finger, y: finger.y - distance }], timestamp: down + time,
        })
        await expect(input(page)).toHaveValue(hz)
        await expect(undo).toBeDisabled()
      }
      await client.send('Input.dispatchTouchEvent', { type, touchPoints: [], timestamp: down + 0.5 })
      if (type === 'touchCancel') {
        await expect(input(page)).toHaveValue('3400')
        await expect(undo).toBeDisabled()
      } else {
        await expect(undo).toBeEnabled()
        await expect(input(page)).toHaveValue('9957')
      }
    }
    await undo.tap()
    await expect(undo).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled()
    await expect(input(page)).toHaveValue('3400')
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  })
})
