import { test, expect, type Page } from '@playwright/test'

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(5)
  return () => expect(errors).toEqual([])
}

const clip = (page: Page, track: string, bar: number) => page.getByRole('button', { name: `Cue ${track}, bar ${bar}`, exact: true })
const steps = (page: Page) => page.locator('#steps button').evaluateAll(keys => keys.map(key => key.textContent))
const hint = (page: Page) => page.locator('#live-hint-text')
/** Press keys and see whether the page kept them from the browser. */
async function kept(page: Page, keys: string) {
  await page.evaluate(() => {
    const seen = window as unknown as { last?: KeyboardEvent }
    delete seen.last
    addEventListener('keydown', event => { seen.last = event }, { capture: true, once: false })
  })
  await page.keyboard.press(keys)
  return page.evaluate(() => (window as unknown as { last?: KeyboardEvent }).last?.defaultPrevented)
}

test('bars are cut, duplicated, looped and zoomed with the keys of Ableton Live', async ({ page }) => {
  const check = await open(page)
  await clip(page, 'Glass Keys', 2).click()
  const notes = await steps(page)
  await clip(page, 'Glass Keys', 3).click()
  expect(await steps(page)).not.toEqual(notes)

  // The copy lands on the next bar and is chosen, so the keys go on from there.
  await clip(page, 'Glass Keys', 2).click()
  await expect(page.locator('#position')).toHaveText('02.1.1')
  await page.keyboard.press('ControlOrMeta+d')
  await expect(page.locator('#bar')).toHaveText('Bar 03')
  expect(await steps(page)).toEqual(notes)
  await page.keyboard.press('ControlOrMeta+d')
  await expect(page.locator('#bar')).toHaveText('Bar 04')
  expect(await steps(page)).toEqual(notes)
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('#undo')).toBeDisabled()

  await clip(page, 'Glass Keys', 2).click()
  await page.keyboard.press('ControlOrMeta+x')
  await expect(clip(page, 'Glass Keys', 2)).not.toHaveClass(/filled/)
  await clip(page, 'Glass Keys', 8).click()
  await page.keyboard.press('ControlOrMeta+v')
  expect(await steps(page)).toEqual(notes)
  // There is no bar after the last one, so nothing changes and Crust says so.
  await page.keyboard.press('ControlOrMeta+d')
  await expect(page.locator('#error')).toHaveText('Bar 8 is the last one. Make the project longer to duplicate it.')

  await page.keyboard.press('ControlOrMeta+l')
  await expect(page.locator('#loop')).toHaveAttribute('title', 'Loop bar 8')
  await page.keyboard.press('ControlOrMeta+l')
  await expect(page.locator('#loop')).toHaveAttribute('title', 'Loop the whole project')

  await page.keyboard.press('+')
  await expect(page.locator('#zoom-fit')).toHaveText('2×')
  await page.keyboard.press('-')
  await expect(page.locator('#zoom-fit')).toHaveText('Fit')
  check()
})

test('F keys mute tracks, S solos, and the letters rest while the computer keys play', async ({ page }) => {
  const check = await open(page)
  const track = (index: number) => page.locator('.track').nth(index)
  await page.keyboard.press('F2')
  await expect(track(1).getByRole('button', { name: /^Mute/ })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('F2')
  await expect(track(1).getByRole('button', { name: /^Mute/ })).toHaveAttribute('aria-pressed', 'false')
  // F5 is the fifth track here, and F8 has no track, so neither reaches the browser.
  expect(await kept(page, 'F5')).toBe(true)
  await expect(track(4).getByRole('button', { name: /^Mute/ })).toHaveAttribute('aria-pressed', 'true')
  expect(await kept(page, 'F8')).toBe(true)
  await expect(hint(page)).toHaveText('This project has no track 8.')

  await track(2).locator('.track-name').click()
  await page.keyboard.press('s')
  await expect(track(2).getByRole('button', { name: /^Solo/ })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('s')

  const metronome = page.getByRole('button', { name: 'Metronome' })
  await page.keyboard.press('m')
  await expect(page.locator('#computer-keys')).toBeChecked()
  await expect(hint(page)).toContainText('The computer keys play notes.')
  await page.keyboard.press('o')
  await expect(metronome).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('m')
  await expect(page.locator('#computer-keys')).not.toBeChecked()
  await page.keyboard.press('o')
  await expect(metronome).toHaveAttribute('aria-pressed', 'true')

  await track(2).locator('.track-name').press('Delete')
  await expect(page.getByRole('dialog')).toContainText('Remove')
  await page.keyboard.press('Escape')
  await expect(page.locator('.track')).toHaveCount(5)
  check()
})

test('panels and project commands open with the keys of Ableton Live', async ({ page }) => {
  const check = await open(page)
  for (const [keys, id] of [['ControlOrMeta+Alt+m', 'mixer'], ['ControlOrMeta+Alt+3', 'roll'], ['ControlOrMeta+Alt+4', 'devices']]) {
    const panel = page.locator('#' + id)
    const shown = await panel.isVisible()
    await page.keyboard.press(keys)
    await expect(panel).toBeVisible({ visible: !shown })
    await page.keyboard.press(keys)
    await expect(panel).toBeVisible({ visible: shown })
  }
  await page.keyboard.press('ControlOrMeta+f')
  const search = page.locator('#browser input[type=search]')
  await expect(search).toBeFocused()
  // Letters go to the field, and not to the shortcuts.
  await page.keyboard.type('some')
  await expect(search).toHaveValue('some')
  await expect(page.locator('.track button[aria-label^=Solo][aria-pressed=true]')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+o')
  await expect(page.getByRole('dialog')).toHaveAttribute('id', 'library')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Alt+b')
  await expect(page.locator('#browser')).toBeHidden()

  await page.keyboard.press('ControlOrMeta+Shift+r')
  await expect(page.getByRole('dialog')).toHaveAttribute('id', 'export-dialog')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByRole('dialog')).toHaveAttribute('id', 'voice-dialog')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(page.locator('#instruments button').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.track')).toHaveCount(6)
  await page.keyboard.press('ControlOrMeta+,')
  await expect(page.locator('#settings')).toHaveAttribute('open', '')
  await page.keyboard.press('ControlOrMeta+,')
  await expect(page.locator('#settings')).not.toHaveAttribute('open')
  await page.keyboard.press('ControlOrMeta+n')
  await expect(page.locator('#title')).toHaveText('Untitled')

  await page.keyboard.press('?')
  const list = page.locator('#shortcut-list')
  await expect(list).toBeVisible()
  await expect(list).toContainText(/Duplicate a bar to the next one(⌘ D|Ctrl \+ D)/)
  // Every row of the list names its keys.
  for (const text of await list.locator('dd').allTextContents()) expect(text).toMatch(/^\S/)
  check()
})

test('Ctrl W closes nothing where the browser hands it to the page', async ({ page }) => {
  const check = await open(page)
  expect(await kept(page, 'ControlOrMeta+w')).toBe(true)
  await expect(hint(page)).toHaveText('Crust stays open. To close it, use the window’s own button.')
  // The same from a text field, a dialog and the Code editor.
  await page.keyboard.press('ControlOrMeta+f')
  expect(await kept(page, 'ControlOrMeta+w')).toBe(true)
  await page.keyboard.press('ControlOrMeta+o')
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await kept(page, 'ControlOrMeta+w')).toBe(true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Code', exact: true }).click()
  await page.locator('#editor .monaco-editor').first().click()
  expect(await kept(page, 'ControlOrMeta+Shift+w')).toBe(true)
  await page.getByRole('button', { name: 'Studio', exact: true }).click()

  // Alt and an arrow would go back a page. The browser keeps its reload.
  await page.locator('#follow').focus()
  expect(await kept(page, 'Alt+ArrowLeft')).toBe(true)
  const reload = await page.evaluate(() => [{ ctrlKey: true }, { metaKey: true }].map(keys => document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true, cancelable: true, ...keys }))))
  expect(reload).toEqual([true, true])
  check()
})

test('the browser asks before a shortcut closes the tab, or a take is lost', async ({ page }) => {
  await open(page)
  await clip(page, 'Glass Keys', 2).click()
  let asked = 0
  page.on('dialog', dialog => {
    expect(dialog.type()).toBe('beforeunload')
    asked++
    return dialog.dismiss()
  })
  // An ordinary tab closes on Ctrl W while the page only knows that Ctrl is down.
  await page.keyboard.down('Control')
  await page.waitForTimeout(600)
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => asked).toBe(1)
  await page.keyboard.up('Control')
  await expect(page.locator('#play')).toBeEnabled()

  // A take needs something to play it with.
  await page.keyboard.press('m')
  await page.keyboard.press('r')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => asked).toBe(2)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'false')

  // Closing it any other way asks nothing, since the project is saved.
  const closed = page.waitForEvent('close')
  await page.close({ runBeforeUnload: true })
  await closed
  expect(asked).toBe(2)
})

test('the full screen opens and closes from the gear menu', async ({ page }) => {
  const check = await open(page)
  test.skip(!await page.evaluate(() => document.fullscreenEnabled), 'This browser has no full screen for a page.')
  const option = page.locator('#fullscreen-option')
  await page.locator('#settings summary').click()
  await option.check()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await expect(page.locator('#settings')).not.toHaveAttribute('open')
  await page.locator('#settings summary').click()
  await expect(option).toBeChecked()
  await option.uncheck()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false)
  check()
})
