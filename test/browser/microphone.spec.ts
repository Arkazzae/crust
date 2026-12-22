import { test, expect } from '@playwright/test'

// Each browser's own test microphone, through its real permission and device calls. WebKit has one when the permission
// is granted. The other two need it switched on.
test.use({
  permissions: async ({ browserName }, use) => use(browserName === 'firefox' ? [] : ['microphone']),
  launchOptions: [async ({ browserName }, use) => use({
    args: browserName === 'chromium' ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] : [],
    firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true },
  }), { scope: 'worker' }],
})

test('the browser microphone opens with its name, records a bar onto a new track and closes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await page.getByRole('button', { name: 'Record audio' }).click()
  const dialog = page.getByRole('dialog', { name: 'Record audio' })
  await expect(page.locator('#voice-state')).toHaveText('Crust does not play the input back. Wear headphones to hear the project while you record.')
  await expect(dialog.getByLabel('Input').locator('option').first()).not.toHaveText('Default input')
  await expect(dialog.getByLabel('Input')).not.toHaveValue('')
  await dialog.getByLabel('Bars').fill('1')
  await dialog.getByLabel('Bars').press('Tab')
  await dialog.getByRole('button', { name: 'Record 1 bar' }).click()
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 bar on Take, from bar 1.', { timeout: 20_000 })
  await expect(page.locator('#undo')).toBeEnabled()
  expect(errors).toEqual([])
  await expect(page.locator('#error')).toBeHidden()
})
