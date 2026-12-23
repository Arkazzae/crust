import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const original = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const cutoff = (page: Page) => page.getByRole('spinbutton', { name: 'Cutoff in Hz' })

async function openCode(page: Page) {
  await page.locator('#code-tab').click()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  await expect(page.locator('#diagnostic')).toHaveAttribute('data-state', 'applied')
}

async function download(page: Page, draft = false, shortcut = false) {
  const pending = page.waitForEvent('download')
  if (shortcut) await page.keyboard.press('ControlOrMeta+s')
  else if (draft) await page.locator('#export-draft').click()
  else {
    await page.locator('#settings summary').click()
    await page.locator('#export').click()
  }
  const file = await pending
  expect(file.suggestedFilename()).toBe(draft ? 'Glass Prelude.draft.strudel' : 'Glass Prelude.strudel')
  return readFileSync(await file.path(), 'utf8')
}

test('Studio to Monaco and back keeps a single clock and two undoable revisions', async ({ page }) => {
  const requests: string[] = []
  const errors: string[] = []
  page.on('request', request => requests.push(request.url()))
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await page.locator('#play').click()
  await page.getByRole('slider', { name: 'Prism Cutoff' }).press('ArrowDown')
  await expect(cutoff(page)).toHaveValue('3030')
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  expect(requests.filter(url => /monaco|editor\.worker/i.test(url))).toEqual([])
  await openCode(page)
  await expect.poll(() => page.workers().some(worker => worker.url().includes('editor.worker'))).toBe(true)
  expect(requests.filter(url => /monaco-.*\.js$/.test(url))).toHaveLength(1)
  await expect(page.locator('#source-tracks button[aria-pressed=true]')).toHaveAccessibleName('Go to Glass Keys')
  const before = await page.locator('#position').innerText()
  await page.keyboard.insertText('1200')
  await expect(page.locator('#apply')).toBeEnabled()
  await expect(page.locator('#position')).not.toHaveText(before)
  await page.locator('#apply').click()
  await expect(page.locator('#diagnostic')).toHaveAttribute('data-state', 'applied')
  await page.locator('#studio-tab').click()
  await expect(cutoff(page)).toHaveValue('1200')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
  for (const [command, hz] of [['undo', '3030'], ['undo', '3400'], ['redo', '3030'], ['redo', '1200']]) {
    await page.locator('#' + command).click()
    await expect(cutoff(page)).toHaveValue(hz)
  }
  await openCode(page)
  expect(await download(page, false, true)).toBe(original.replace('.lpf(3400)', '.lpf(1200)'))
  expect(requests.filter(url => /monaco-.*\.js$/.test(url))).toHaveLength(1)
  expect(requests.some(url => new URL(url).origin !== new URL(page.url()).origin)).toBe(false)
  expect(errors).toEqual([])
})

test('Code waits for a project that is slow to open, and the click is not lost', async ({ page }) => {
  await page.addInitScript(() => {
    const { open } = IDBFactory.prototype
    const { set } = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args)
      Object.defineProperty(request, 'onsuccess', {
        set(handler: (event: Event) => void) {
          set!.call(request, (event: Event) => setTimeout(() => handler.call(request, event), 1000))
        },
      })
      return request
    }
  })
  await page.goto('./')
  await expect(page.locator('#code-tab')).toBeDisabled()
  await openCode(page)
})

test('diagnostics keep invalid drafts separate from playback and applied export', async ({ page }) => {
  await page.goto('./')
  await page.locator('#play').click()
  await openCode(page)
  await page.keyboard.insertText('90000')
  const status = page.locator('#diagnostic')
  await expect(status).toContainText('Line 25, column 10')
  await expect(status).toContainText('between 20 and 20000')
  await expect(page.locator('#editor .squiggly-error').first()).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('#apply')).toBeDisabled()
  await page.keyboard.press('ControlOrMeta+a')
  // Remove the final newline and the closing parenthesis from the actual model.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  const broken = original.slice(0, -2)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(status).toHaveAttribute('data-state', 'error')
  await expect(status).toContainText('Line 5, column 6')
  await expect(status).toContainText('closing parenthesis')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  const before = await page.locator('#position').innerText()
  expect(await download(page, true)).toBe(broken)
  expect(await download(page)).toBe(original)
  await expect(page.locator('#position')).not.toHaveText(before)
  await page.locator('#studio-tab').click()
  await expect(page.locator('#draft-guard')).toBeVisible()
  await expect(page.locator('#code')).toBeVisible()
  await page.locator('#revert').click()
  await expect(cutoff(page)).toHaveValue('3400')
  await expect(page.locator('#undo')).toBeDisabled()
  await openCode(page)
  await expect(page.locator('#editor .squiggly-error')).toHaveCount(0)
  await expect(page.locator('#export-draft')).toBeDisabled()
})

test('diagnostics read a long draft to its end', async ({ page }) => {
  const bar = `[${Array(32).fill('[c4,e4,g4,b4]').join(' ')}]`
  const track = `note("<${Array(24).fill(bar).join(' ')}>").s("sine")`
  const long = `// Long\nstack(\n${Array(4).fill(track).join(',\n')}\n)\n`
  expect(long.length).toBeGreaterThan(40_000)
  await page.goto('./')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Long.strudel', mimeType: 'text/plain', buffer: Buffer.from(long) })
  await expect(page.locator('#title')).toHaveText('Long')
  await openCode(page)
  await page.keyboard.press('ControlOrMeta+End')
  // A mistake after the last track is the only one in the file.
  await page.keyboard.insertText('alert(0)')
  const status = page.locator('#diagnostic')
  await expect(status).toHaveAttribute('data-state', 'error')
  await expect(status).toContainText('Line 8, column 1')
  // Comments are fine, and the check that follows finds nothing.
  await page.keyboard.press('Home')
  await page.keyboard.insertText('// ')
  await expect(status).toHaveAttribute('data-state', 'draft')
  await page.waitForTimeout(1000)
  await expect(status).toHaveAttribute('data-state', 'draft')
  await expect(page.locator('#editor .squiggly-error')).toHaveCount(0)
})

test('the track list follows the selection and editor keys do not seek or toggle playback', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Cue Cloud Pad, bar 5' }).click()
  await page.getByRole('button', { name: 'Mute Sub Bass' }).click()
  await openCode(page)
  await expect(page.getByRole('button', { name: 'Go to Cloud Pad' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Go to Soft Pluck' }).click()
  await page.keyboard.press('Space')
  await page.keyboard.insertText('700')
  await page.keyboard.press('Home')
  await expect(page.locator('#position')).toHaveText('05.1.1')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.locator('#apply')).toBeDisabled()
  await page.locator('#studio-tab').click()
  await expect(page.locator('#name')).toHaveText('Soft Pluck')
  await expect(cutoff(page)).toHaveValue('700')
  await expect(page.getByRole('button', { name: 'Mute Sub Bass' })).toHaveAttribute('aria-pressed', 'true')
  expect(await download(page)).toBe(original.replace('.lpf(4400)', '.lpf( 700)'))
})

test('applying a different track list updates Studio, device availability and tempo', async ({ page }) => {
  await page.goto('./')
  await openCode(page)
  await page.keyboard.press('ControlOrMeta+a')
  // One line at a time. Firefox's test driver enters a line break in the text twice.
  await page.keyboard.insertText('setcpm(30)')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('note("~").s("sine")')
  await page.locator('#apply').click()
  await page.locator('#studio-tab').click()
  await expect(page.locator('.track')).toHaveCount(1)
  await expect(page.locator('#bpm')).toHaveValue('120')
  for (const name of ['Aura', 'Prism', 'Rust', 'Orbit']) {
    await expect(page.getByRole('button', { name: name + ' power' })).toHaveAttribute('aria-pressed', 'false')
  }
  await expect(page.locator('#expression')).toHaveText('Off')
  await expect(page.getByRole('slider', { name: 'Prism Cutoff' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('#rule code')).toHaveText('"~"')
  await expect(page.locator('#steps')).toBeHidden()
  await page.locator('#undo').click()
  await expect(page.locator('.track')).toHaveCount(5)
  await expect(page.locator('#bpm')).toHaveValue('104')
  await expect(cutoff(page)).toHaveValue('3400')
  await page.locator('#redo').click()
  await expect(page.locator('.track')).toHaveCount(1)
})

test('Studio, playback and export stay usable if the editor bundle fails', async ({ page }) => {
  await page.route(/\/monaco-[^/]+\.js$/, route => route.abort())
  await page.goto('./')
  await page.locator('#code-tab').click()
  await expect(page.locator('#loading')).toContainText('Monaco could not load')
  await page.locator('#studio-tab').click()
  await page.locator('#play').click()
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  await cutoff(page).fill('1200')
  await cutoff(page).press('Enter')
  expect(await download(page)).toBe(original.replace('.lpf(3400)', '.lpf(1200)'))
})

test('narrow Code layouts keep the selection and draft actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('./')
  await openCode(page)
  await page.keyboard.insertText('1200')
  for (const width of [320, 540, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 720 })
    await expect(page.locator('#apply')).toBeInViewport()
    await expect(page.locator('#export-draft')).toBeInViewport()
    await expect(page.locator('#diagnostic')).toBeInViewport()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.locator('#apply').click()
  await page.locator('#studio-tab').click()
  await expect(cutoff(page)).toHaveValue('1200')
})

test('Apply still validates when the background worker cannot load', async ({ page }) => {
  await page.route(/\/editor\.worker-[^/]+\.js$/, route => route.abort())
  await page.goto('./')
  await openCode(page)
  await page.keyboard.insertText('99999')
  await page.locator('#apply').click()
  await expect(page.locator('#diagnostic')).toContainText('between 20 and 20000')
  await page.locator('#revert').click()
  await page.keyboard.insertText('1200')
  await page.locator('#apply').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('#code-tab')).toBeFocused()
  await page.locator('#studio-tab').click()
  await expect(cutoff(page)).toHaveValue('1200')
})

test('an in-flight editor import cannot restore a stale Studio revision', async ({ page }) => {
  let resume!: () => void
  const ready = new Promise<void>(resolve => { resume = resolve })
  await page.route(/\/monaco-[^/]+\.js$/, async route => {
    await ready
    await route.continue()
  })
  await page.goto('./')
  await page.locator('#code-tab').click()
  await expect(page.locator('#loading')).toBeVisible()
  await page.locator('#studio-tab').click()
  await cutoff(page).fill('750')
  await cutoff(page).press('Enter')
  await page.locator('#code-tab').click()
  resume()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  await page.keyboard.insertText('820')
  expect(await download(page, true)).toBe(original.replace('.lpf(3400)', '.lpf(820)'))
  await page.locator('#revert').click()
  await page.locator('#studio-tab').click()
  await expect(cutoff(page)).toHaveValue('750')
})

test('the editor starts loading when the pointer reaches its tab', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  const editor = () => requests.filter(url => /\/monaco-[^/]+\.js$/.test(url)).length
  await page.goto('./')
  await expect(page.locator('#code-tab')).toBeEnabled()
  expect(editor()).toBe(0)
  await page.locator('#code-tab').hover()
  await expect.poll(editor).toBe(1)
  await expect(page.locator('#code')).toBeHidden()
  await openCode(page)
  expect(editor()).toBe(1)
})
