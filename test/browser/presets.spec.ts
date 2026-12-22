import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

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

// The names of the presets this browser keeps, read straight from storage.
function stored(page: Page) {
  return page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open('crust-studio')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const get = request.result.transaction('workspace').objectStore('workspace').get('presets')
      get.onsuccess = () => {
        request.result.close()
        resolve((get.result ?? []).map((entry: { name: string }) => entry.name))
      }
    }
  }))
}

test('a saved preset joins the menu and the Browser, stays after a reload and travels as a file', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Aura preset' })
  await preset.selectOption('Wide hall')
  await page.getByRole('slider', { name: 'Aura Space' }).press('ArrowUp')
  await expect(preset).toHaveValue('Custom')
  const expression = await page.locator('#expression').textContent()

  // A built-in name is refused, then a new one is saved and picked.
  await page.getByRole('button', { name: 'Save Aura preset' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save Aura preset' })
  await expect(dialog.locator('#preset-values')).toHaveText(expression!)
  await dialog.getByLabel('Preset name').fill('Wide hall')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Aura already has a preset called Wide hall.')
  await dialog.getByLabel('Preset name').fill('Big room')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(preset).toHaveValue('Big room')
  await expect(preset.locator('optgroup[label="Saved"] option')).toHaveText(['Big room'])
  await expect.poll(() => stored(page)).toEqual(['Big room'])

  await page.keyboard.press('/')
  await page.keyboard.type('big')
  const listed = page.getByRole('button', { name: 'Aura preset Big room' })
  await expect(listed).toContainText('Saved')
  await page.keyboard.press('Escape')

  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  await expect(preset).toHaveValue('Big room')
  await preset.selectOption('Tape echo')
  await preset.selectOption('Big room')
  await expect(page.locator('#expression')).toHaveText(expression!)
  const withPreset = await download(page)
  expect(withPreset).not.toBe(demo)

  // Export, delete and import again.
  await page.keyboard.press('ControlOrMeta+,')
  await page.locator('#sounds-tab').click()
  await page.getByRole('button', { name: 'Manage presets…' }).click()
  const manage = page.getByRole('dialog', { name: 'Your presets' })
  const pending = page.waitForEvent('download')
  await manage.getByRole('button', { name: 'Export' }).click()
  const exported = await pending
  expect(exported.suggestedFilename()).toBe('Crust presets.json')
  const file = JSON.parse(readFileSync(await exported.path(), 'utf8'))
  expect(file.format).toBe('crust-presets')
  expect(file.presets.map((entry: { name: string }) => entry.name)).toEqual(['Big room'])

  await manage.getByRole('button', { name: 'Delete Aura preset Big room' }).click()
  await expect(manage.getByRole('status')).toHaveText('Deleted Big room.')
  await expect(manage.getByRole('button', { name: 'Export' })).toBeDisabled()
  await expect(preset).toHaveValue('Custom')
  await expect.poll(() => stored(page)).toEqual([])

  await manage.locator('#preset-file').setInputFiles({
    name: 'not presets.json', mimeType: 'application/json', buffer: Buffer.from('{"presets": []}'),
  })
  await expect(manage.getByRole('status')).toHaveText('Choose a Crust presets file.')
  await manage.locator('#preset-file').setInputFiles(await exported.path())
  await expect(manage.getByRole('status')).toHaveText('Imported 1 preset.')
  await expect(manage.getByRole('button', { name: 'Delete Aura preset Big room' })).toBeVisible()
  await expect(preset).toHaveValue('Big room')
  await manage.getByRole('button', { name: 'Close' }).click()
  expect(await download(page)).toBe(withPreset)
  await check()
})

test('a Nova preset keeps the oscillator, and new instruments bring their modules', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Nova preset' })
  const oscillator = page.getByRole('combobox', { name: 'Nova oscillator' })
  await preset.selectOption('Hyper saw')
  await page.getByRole('slider', { name: 'Nova Unison Voices' }).press('ArrowUp')
  await expect(preset).toHaveValue('Custom')
  const sound = await page.locator('#nova-expression').textContent()

  await page.getByRole('button', { name: 'Save Nova preset' }).click()
  await page.getByLabel('Preset name').fill('Wider saw')
  await page.getByLabel('Preset name').press('Enter')
  await expect(preset).toHaveValue('Wider saw')

  await preset.selectOption('Init')
  await expect(oscillator).toHaveValue('sawtooth')
  await preset.selectOption('Wider saw')
  await expect(oscillator).toHaveValue('supersaw')
  await expect(page.locator('#nova-expression')).toHaveText(sound!)

  // New instruments start with their Nova modules switched on.
  await page.keyboard.press('/')
  await page.getByRole('button', { name: 'Add FM Bell track' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  await expect(oscillator).toHaveValue('sine')
  await expect(page.getByRole('button', { name: 'Nova FM power' })).toHaveAttribute('aria-pressed', 'true')
  expect(await download(page)).toMatch(/\.orbit\(5\)\n {4}\.fm\([\d.]+\)\.fmh\([\d.]+\)\.fmdecay\([\d.]+\)\n\)/)
  await check()
})

test('a switched-off device saves the values it would restore, and noise saves only its oscillator', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const power = page.getByRole('button', { name: 'Aura power' })
  await page.getByRole('slider', { name: 'Aura Echo' }).press('ArrowUp')
  const expression = await page.locator('#expression').textContent()
  await power.click()
  await expect(power).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Save Aura preset' }).click()
  await expect(page.locator('#preset-values')).toHaveText(expression!)
  await page.getByLabel('Preset name').fill('Kept')
  await page.getByLabel('Preset name').press('Enter')
  // Saving writes no source, so Aura stays off until the preset is applied.
  await expect(power).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('combobox', { name: 'Aura preset' }).selectOption('Kept')
  await expect(power).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#expression')).toHaveText(expression!)

  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  await page.getByRole('combobox', { name: 'Nova oscillator' }).selectOption('pink')
  await page.getByRole('button', { name: 'Save Nova preset' }).click()
  await expect(page.locator('#preset-values')).toHaveText('.s("pink")')
  await page.getByLabel('Preset name').fill('Pink air')
  await page.getByLabel('Preset name').press('Enter')
  await expect(page.getByRole('combobox', { name: 'Nova preset' })).toHaveValue('Pink air')
  await check()
})

test('without storage, saved presets say they last only for this tab', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new DOMException('Storage blocked', 'SecurityError') },
  }))
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Aura preset' })
  await page.getByRole('button', { name: 'Save Aura preset' }).click()
  await expect(page.locator('#preset-note')).toHaveText('This browser cannot store presets here. Export them before you close this tab.')
  // The demo already uses a built-in preset, so a copy of it would never show in the menu.
  await page.getByLabel('Preset name').fill('Tab only')
  await page.getByLabel('Preset name').press('Enter')
  await expect(page.getByRole('alert')).toHaveText('These values are already the preset Night tunnel.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('slider', { name: 'Aura Echo' }).press('ArrowUp')
  await page.getByRole('button', { name: 'Save Aura preset' }).click()
  await page.getByLabel('Preset name').fill('Tab only')
  await page.getByLabel('Preset name').press('Enter')
  await expect(preset).toHaveValue('Tab only')
  await page.keyboard.press('ControlOrMeta+,')
  await page.locator('#sounds-tab').click()
  await page.getByRole('button', { name: 'Manage presets…' }).click()
  await expect(page.locator('#presets-hint')).toContainText('last until you close this tab')
  await expect(page.getByRole('button', { name: 'Delete Aura preset Tab only' })).toBeVisible()
  await check()
})

test('the arrows and [ ] step through presets while playing, and one undo returns to the sound before', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  const preset = page.getByRole('combobox', { name: 'Aura preset' })
  await expect(preset).toHaveValue('Night tunnel')
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Pause')

  await page.getByRole('button', { name: 'Next Aura preset' }).click()
  await expect(preset).toHaveValue('Small room')
  await expect(page.locator('#preset-status')).toHaveText('Aura preset Small room')
  await page.keyboard.press(']')
  await expect(preset).toHaveValue('Wide hall')
  await expect(page.locator('#expression')).toHaveText('.delay(0.13).delaytime(0.56).room(0.73)')
  // Back past the first preset wraps to the last one.
  for (let i = 0; i < 3; i++) await page.keyboard.press('[')
  await expect(preset).toHaveValue('Long trail')
  // A menu with focus still hands [ and ] to the presets.
  await preset.focus()
  await page.keyboard.press(']')
  await expect(preset).toHaveValue('Night tunnel')
  await page.keyboard.press(']')
  await expect(preset).toHaveValue('Small room')
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Pause')

  await page.getByRole('button', { name: 'Previous Aura preset' }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(preset).toHaveValue('Night tunnel')
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)

  // Nova steps through its headings. Its sound starts on no preset, so forward begins at Init.
  await page.getByRole('button', { name: 'Nova', exact: true }).click()
  const nova = page.getByRole('combobox', { name: 'Nova preset' })
  await expect(nova).toHaveValue('Custom')
  expect(await nova.locator('optgroup').evaluateAll(groups => groups.map(group => (group as HTMLOptGroupElement).label)))
    .toEqual(['Start', 'Bass', 'Lead', 'Keys and plucks', 'Pads', 'Drums and effects'])
  await page.getByRole('button', { name: 'Next Nova preset' }).click()
  await expect(nova).toHaveValue('Init')
  await page.keyboard.press(']')
  await expect(nova).toHaveValue('Wobble')
  await expect(page.locator('#nova-expression')).toHaveText('.s("sawtooth")')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(nova).toHaveValue('Custom')
  expect(await download(page)).toBe(demo)
  await page.locator('#play').click()
  await check()
})
