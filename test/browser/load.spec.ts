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

const panel = (page: Page) => page.getByRole('region', { name: 'Audio load' })
const toggle = (page: Page) => page.locator('footer').getByRole('button', { name: 'Audio load', exact: true })

test('the monitor counts voices and names the tracks that play, without the muted ones', async ({ page }) => {
  const check = await open(page)
  await expect(toggle(page)).toHaveText('0%')
  await toggle(page).click()
  await expect(panel(page)).toContainText('Press Play to see what each track takes.')
  await expect(panel(page).locator('#load-voices')).toHaveText('0 of 48')
  await page.locator('#play').click()
  await expect(panel(page).locator('#load-voices')).toHaveText(/^([1-9]|[1-4]\d) of 48$/)
  // Glass Keys plays every step into a reverb of its own, which costs more than all its voices.
  const keys = panel(page).getByRole('button', { name: /^Glass Keys/ })
  await expect(keys).toContainText('mostly reverb')
  await expect(panel(page)).not.toContainText('Press Play')

  await panel(page).getByRole('button', { name: /^Cloud Pad/ }).click()
  await expect(page.locator('#name')).toHaveText('Cloud Pad')
  await page.getByRole('button', { name: 'Mute Glass Keys' }).first().click()
  await expect(keys).toBeHidden({ timeout: 15_000 })

  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await check()
})

test('playback goes on where the monitor cannot load', async ({ page }) => {
  await page.addInitScript(() => {
    const { addModule } = AudioWorklet.prototype
    AudioWorklet.prototype.addModule = async function (url: string | URL) {
      if (!String(url).includes('load.worklet')) return addModule.call(this, url)
      Object.assign(window, { refused: true })
      throw new DOMException('Not here', 'AbortError')
    }
  })
  const check = await open(page)
  await page.waitForFunction(() => (window as unknown as { refused?: true }).refused)
  await page.locator('#play').click()
  await expect(page.locator('#position')).toHaveText(/^01\.[34]/)
  await expect(toggle(page)).toHaveText('0%')
  await check()
})

for (const width of [320, 375, 541, 601, 1001, 1101, 1121]) {
  test(`the monitor and its panel fit a window ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 })
    const check = await open(page)
    const inside = async (name: string) => {
      const box = (await page.locator(name).boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
    }
    for (const id of ['#inspector-toggle', '#load-toggle', '#shortcuts', '#browser-toggle']) await inside(id)
    await toggle(page).click()
    await inside('#load')
    await panel(page).getByRole('button', { name: 'Hide Audio load' }).click()
    await expect(panel(page)).toBeHidden()
    await expect(toggle(page)).toBeFocused()
    await check()
  })
}
