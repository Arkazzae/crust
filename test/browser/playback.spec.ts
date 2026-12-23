import { test, expect, type Page } from '@playwright/test'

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

async function hearOutput(page: Page) {
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
}

// The position moves on, so nothing stopped or restarted playback.
async function stillPlaying(page: Page) {
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  const before = await page.locator('#position').innerText()
  await expect(page.locator('#position')).not.toHaveText(before)
  await hearOutput(page)
}

async function hide(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    Object.defineProperty(document, 'visibilityState', { value: value ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

test('playback keeps going through panels, track edits, Code, a hidden tab and resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const check = await open(page)
  await page.keyboard.press('Space')
  await stillPlaying(page)

  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  await page.locator('#mixer-toggle').click()
  await stillPlaying(page)

  const browser = page.getByRole('complementary', { name: 'Browser' })
  await browser.getByRole('button', { name: 'Add Mono Lead track' }).click()
  await expect(page.locator('#count')).toHaveText('06')
  await page.locator('#steps button').first().click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await inspector.getByRole('slider', { name: 'Attack' }).press('ArrowUp')
  await stillPlaying(page)
  await inspector.getByRole('button', { name: 'Remove track' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator('#count')).toHaveText('05')
  await stillPlaying(page)

  await page.locator('#code-tab').click()
  await expect(page.locator('#code')).toBeVisible()
  await stillPlaying(page)
  await page.locator('#studio-tab').click()
  await expect(inspector).toBeVisible()

  await hide(page, true)
  await hide(page, false)
  await stillPlaying(page)

  for (const [width, height] of [[1280, 800], [768, 1024], [375, 812], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await stillPlaying(page)
  }
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await check()
})

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

  test('taps open the drawers, edit a bar, add a track and work the mixer', async ({ page }) => {
    const check = await open(page)
    const inspector = page.getByRole('complementary', { name: 'Inspector' })
    await page.getByRole('button', { name: 'Inspector', exact: true }).tap()
    await expect(inspector).toBeVisible()
    await inspector.getByRole('button', { name: 'Transpose up a semitone' }).tap()
    await expect(page.locator('#steps button').first()).toContainText('c#4')
    await page.locator('#scrim').tap({ position: { x: 340, y: 300 } })
    await expect(inspector).toBeHidden()

    const browser = page.getByRole('complementary', { name: 'Browser' })
    await page.getByRole('button', { name: 'Browser', exact: true }).tap()
    await browser.getByRole('button', { name: 'Add Soft Pluck track' }).tap()
    await expect(browser).toBeHidden()
    await expect(page.locator('#count')).toHaveText('06')
    await expect(page.locator('#name')).toHaveText('Soft Pluck 2')

    await page.locator('#mixer-toggle').tap()
    const strip = page.locator('.strip').filter({ has: page.getByRole('button', { name: 'Select Soft Pluck 2' }) })
    await strip.getByRole('button', { name: /^Solo/ }).tap()
    await expect(strip.getByRole('button', { name: /^Solo/ })).toHaveAttribute('aria-pressed', 'true')
    await page.locator('#undo').tap()
    await expect(page.locator('#count')).toHaveText('05')
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0)
    await check()
  })
})

test('audio loads before the first Play and stays silent until then', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.AudioContext
    const contexts: AudioContext[] = []
    const modules: string[] = []
    Object.assign(window, { contexts, modules })
    const { addModule } = AudioWorklet.prototype
    AudioWorklet.prototype.addModule = async function (url: string | URL) {
      await addModule.call(this, url)
      modules.push(String(url))
    }
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options)
        contexts.push(this)
      }
    }
  })
  const check = await open(page)
  await expect.poll(() => page.evaluate(() => (window as unknown as { modules: string[] }).modules.length)).toBeGreaterThan(0)
  const states = () => page.evaluate(() => (window as unknown as { contexts: AudioContext[] }).contexts.map(context => context.state))
  await expect.poll(states).toEqual(['suspended'])
  await page.locator('#play').click()
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  expect(await states()).toEqual(['running'])
  await check()
})

test('a page without audio opens quietly, and Play says what is wrong', async ({ page }) => {
  await page.addInitScript(() => {
    window.AudioContext = class { constructor() { throw new DOMException('No audio', 'NotSupportedError') } } as unknown as typeof AudioContext
  })
  const check = await open(page)
  await page.waitForTimeout(300)
  await check()
  await page.locator('#play').click()
  await expect(page.locator('#error')).toContainText('Playback failed')
})

test('both fonts load with the page, once each', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  const check = await open(page)
  await page.evaluate(() => document.fonts.ready)
  const fonts = await page.locator('head link[rel=preload][as=font]').evaluateAll(links => links.map(link => (link as HTMLLinkElement).href))
  expect(fonts).toHaveLength(2)
  for (const font of fonts) expect(requests.filter(url => url === font)).toHaveLength(1)
  await check()
})
