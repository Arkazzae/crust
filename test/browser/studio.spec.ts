import { test, expect, type Page } from '@playwright/test'

async function open(page: Page) {
  const requests: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => requests.push(request.url()))
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
  await expect(page.locator('#steps button')).toHaveCount(16)
  await expect(page.locator('#position')).toHaveText('01.1.1')
  return async () => {
    expect(requests.filter(url => /monaco|editor\.worker/i.test(url))).toEqual([])
    expect(requests.filter(url => /^https?:/.test(url) && new URL(url).origin !== new URL(page.url()).origin)).toEqual([])
    expect(errors).toEqual([])
    await expect(page.locator('#error')).toBeHidden()
  }
}

async function hearOutput(page: Page) {
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
}

test('audio, position and controls survive resize and view changes', async ({ page }) => {
  const check = await open(page)
  const play = page.locator('#play')
  const position = page.locator('#position')
  await page.keyboard.press('Space')
  await expect(play).toHaveAccessibleName('Pause')
  await hearOutput(page)
  await expect(position).not.toHaveText('01.1.1')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: 'Devices', exact: true }).click()
  await expect(page.locator('#devices')).toBeHidden()
  await hearOutput(page)
  await page.setViewportSize({ width: 1152, height: 820 })
  await play.click()
  await expect(play).toHaveAccessibleName('Play')
  const paused = await position.innerText()
  await page.waitForTimeout(300)
  await expect(position).toHaveText(paused)
  await page.getByRole('button', { name: 'Cue Cloud Pad, bar 5' }).click()
  await expect(position).toHaveText('05.1.1')
  await play.click()
  await hearOutput(page)
  await expect(position).toHaveText(/^05\./)
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(position).toHaveText('01.1.1')
  await expect(play).toHaveAccessibleName('Play')
  await check()
})

test('drag preview, cancel, keyboard seek and step keys share one position', async ({ page }) => {
  const check = await open(page)
  const ruler = page.getByRole('slider', { name: 'Seek by step' })
  const box = (await ruler.boundingBox())!
  const position = page.locator('#position')
  await page.mouse.move(box.x + 4, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + 12, { steps: 4 })
  await expect(position).toHaveText('05.1.1')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(position).toHaveText('01.1.1')
  await ruler.click({ position: { x: box.width * 0.75 + 1, y: 12 } })
  await expect(position).toHaveText('07.1.1')
  await ruler.press('ArrowRight')
  await expect(position).toHaveText('07.1.2')
  await expect(page.locator('#bar')).toHaveText('Bar 07')
  await page.locator('#steps button').first().press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#steps button').nth(2)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#steps button').nth(2)).toHaveAccessibleName('Step 3, rest')
  await expect(position).toHaveText('07.1.2')
  await page.keyboard.press('Home')
  await expect(position).toHaveText('01.1.1')
  await check()
})

test('a loop wraps and one-shot playback stops at the eighth bar', async ({ page }) => {
  const check = await open(page)
  const end = page.locator('#seek')
  const play = page.locator('#play')
  await end.press('End')
  await expect(page.locator('#position')).toHaveText('08.4.4')
  await play.click()
  await expect(page.locator('#position')).toHaveText(/^01\./)
  await expect(play).toHaveAccessibleName('Pause')
  await page.locator('#loop').click()
  await end.press('End')
  await expect(play).toHaveAccessibleName('Play')
  await expect(page.locator('#position')).toHaveText('01.1.1')
  await check()
})

test('device preview, mix reset, shortcuts and source archive', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Prism', exact: true }).click()
  await expect(page.locator('#expression')).toContainText('.lpf(3400)')
  await page.getByRole('button', { name: 'Solo Glass Keys' }).click()
  await expect(page.locator('.lane.quiet')).toHaveCount(4)
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Settings…' }).click()
  await page.getByRole('button', { name: 'Reset monitor mix' }).click()
  await expect(page.locator('.lane.quiet')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Mute Glass Keys' }).click()
  await expect(page.locator('.lane.quiet')).toHaveCount(1)
  // Safari does not focus a button on a click, so the keyboard opens the dialog.
  await page.locator('#shortcuts').press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#shortcuts')).toBeFocused()
  await page.locator('#about').click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#source').click()])
  expect(file.suggestedFilename()).toBe('crust-source.zip')
  expect(await file.failure()).toBeNull()
  await check()
})

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' })

  test('small displays and reduced motion keep the timeline usable', async ({ page }) => {
    const check = await open(page)
    for (const [width, height] of [[320, 640], [375, 812], [768, 1024], [1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height })
      const geometry = await page.evaluate(() => ({
        overflow: document.body.scrollWidth - innerWidth,
        gap: document.querySelector('footer')!.getBoundingClientRect().top -
          document.querySelector('#readings')!.getBoundingClientRect().bottom,
      }))
      expect(geometry.overflow).toBe(0)
      expect(geometry.gap).toBeGreaterThanOrEqual(-1)
    }
    await page.getByRole('button', { name: 'Cue Glass Keys, bar 4' }).tap()
    await page.locator('#steps button').nth(8).tap()
    await expect(page.locator('#steps button').nth(8)).toHaveAccessibleName('Step 9, rest')
    await expect(page.locator('#position')).toHaveText('04.1.1')
    await page.getByRole('button', { name: 'Aura', exact: true }).tap()
    const scope = () => page.locator('.scope canvas').evaluate(el => (el as HTMLCanvasElement).toDataURL())
    const before = await scope()
    await page.locator('#play').tap()
    await hearOutput(page)
    await expect(page.locator('#position')).not.toHaveText('04.1.1')
    expect(await scope()).toBe(before)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect.poll(async () => (await scope()) !== before).toBe(true)
    await page.locator('#stop').tap()
    await expect(page.locator('#position')).toHaveText('01.1.1')
    await check()
  })
})
