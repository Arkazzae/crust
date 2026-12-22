import { test, expect, type Page } from '@playwright/test'

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
  return () => expect(errors).toEqual([])
}

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' })
const tab = (page: Page, name: string) => settings(page).getByRole('tab', { name })

test('the gear menu holds the project and one way to the settings', async ({ page }) => {
  const check = await open(page)
  await page.locator('#settings summary').click()
  const items = page.locator('#settings .menu button:visible')
  await expect(items).toHaveText([/^New project/, /^Open local project…/, /^Rename project…/, /^Import \.strudel or MIDI…/,
    /^Add MIDI or a sample…/, /^Export \.strudel/, /^Export audio or MIDI…/, /^Settings…/])
  await page.getByRole('button', { name: 'Settings…' }).press('Enter')
  await expect(settings(page)).toBeVisible()
  await expect(page.locator('#settings')).not.toHaveAttribute('open')
  await expect(tab(page, 'Playback')).toBeFocused()

  // The arrow keys go through the pages, round the end too, and only the page on show can take the focus.
  for (const name of ['Recording', 'MIDI and keys', 'Sounds', 'Display', 'Shortcuts', 'Playback']) {
    await page.keyboard.press('ArrowDown')
    await expect(tab(page, name)).toBeFocused()
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
    await expect(settings(page).getByRole('tabpanel')).toHaveCount(1)
    await expect(settings(page).getByRole('tabpanel')).toHaveAccessibleName(name)
  }
  await page.keyboard.press('Escape')
  await expect(settings(page)).toBeHidden()
  await expect(page.locator('#settings summary')).toBeFocused()
  check()
})

test('settings and the buttons outside them show the same state, and stay after a reload', async ({ page }) => {
  const check = await open(page)
  const metronome = page.getByRole('button', { name: 'Metronome' })
  await page.keyboard.press('ControlOrMeta+,')
  const click = settings(page).getByRole('checkbox', { name: 'Click on every beat while the project plays' })
  await click.check()
  await expect(metronome).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('o')
  await page.keyboard.press('ControlOrMeta+,')
  await expect(click).not.toBeChecked()
  await click.check()

  // Until the next frame the keys still go to the field that had the focus when the window closed.
  await click.evaluate(field => {
    field.closest('dialog')!.close()
    const mac = /Mac/.test(navigator.platform)
    field.dispatchEvent(new KeyboardEvent('keydown', {
      key: ',', code: 'Comma', ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true,
    }))
  })
  await expect(settings(page)).toBeVisible()

  await tab(page, 'Display').click()
  await settings(page).getByRole('checkbox', { name: 'Show mixer' }).check()
  await expect(settings(page).getByRole('checkbox', { name: 'Show devices' })).not.toBeChecked()
  await settings(page).getByRole('checkbox', { name: 'Show elapsed time' }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('#mixer')).toBeVisible()
  await expect(page.locator('#position')).toHaveText('00:00.0')
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.reload()
  await expect(page.locator('#mixer')).toBeVisible()
  await expect(metronome).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#position')).toHaveText('00:00.0')

  // Live, the question mark and the last page each open their own.
  await page.getByRole('button', { name: 'Play live' }).click()
  await expect(tab(page, 'MIDI and keys')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+,')
  await expect(tab(page, 'MIDI and keys')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('?')
  await expect(tab(page, 'Shortcuts')).toHaveAttribute('aria-selected', 'true')
  check()
})

test('settings that need a window of their own hand over to it', async ({ page }) => {
  const check = await open(page)
  await page.keyboard.press('ControlOrMeta+,')
  await tab(page, 'Sounds').click()
  await settings(page).getByRole('button', { name: 'Manage presets…' }).click()
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Your presets')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+,')
  await tab(page, 'Recording').click()
  await settings(page).getByRole('button', { name: 'Input and latency…' }).click()
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Record audio')
  await page.keyboard.press('Escape')

  // The demo is one of the projects to open.
  await page.keyboard.press('ControlOrMeta+n')
  await expect(page.locator('#title')).toHaveText('Untitled')
  await page.keyboard.press('ControlOrMeta+o')
  await page.getByRole('button', { name: 'Open the demo' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('#title')).toHaveText(/^Glass Prelude/)
  await expect(page.locator('.track')).toHaveCount(5)
  check()
})

test('the settings fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const check = await open(page)
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Settings…' }).click()
  for (const name of ['Playback', 'Recording', 'MIDI and keys', 'Sounds', 'Display', 'Shortcuts']) {
    await tab(page, name).click()
    // The row scrolls by whole pixels, so the last one can miss a fraction of one.
    await expect(tab(page, name)).toBeInViewport({ ratio: 0.99 })
    expect(await page.locator('#settings-pages').evaluate(item => item.scrollWidth - item.clientWidth)).toBe(0)
  }
  check()
})
