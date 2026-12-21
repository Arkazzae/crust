import { test, expect, type Page, type Request } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { packs, sampleHost, sampleSounds } from '../../src/project/sounds.ts'

// Half a second of a 220 Hz tone as a 16-bit mono WAV, served for every sample file.
function tone() {
  const rate = 48000
  const frames = rate / 2
  const data = Buffer.alloc(44 + frames * 2)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + frames * 2, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * 16000), 44 + i * 2)
  return data
}

function mapOf(pack: 'piano' | 'vcsl') {
  return JSON.stringify(Object.fromEntries(sampleSounds.filter(item => item.pack === pack).map(item =>
    [item.name, item.pitched ? { c3: [`Test/${item.name} C3.wav`], c4: `Test/${item.name} C4.wav` } : [`Test/${item.name}.wav`]])))
}

/** Serve the sample host from fixtures, or refuse it. Returns every request the page sent there. */
async function serveSamples(page: Page, blocked = false) {
  const requests: Request[] = []
  const wav = tone()
  await page.route(sampleHost + '**', route => {
    const request = route.request()
    requests.push(request)
    if (blocked) return route.abort('connectionrefused')
    const url = request.url()
    const headers = { 'access-control-allow-origin': '*' }
    if (url === packs.vcsl.map) return route.fulfill({ headers, contentType: 'application/json', body: mapOf('vcsl') })
    if (url === packs.piano.map) return route.fulfill({ headers, contentType: 'application/json', body: mapOf('piano') })
    return route.fulfill({ headers, contentType: 'audio/wav', body: wav })
  })
  return requests
}

async function open(page: Page) {
  const others: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const url = request.url()
    if (/^https?:/.test(url) && new URL(url).hostname !== '127.0.0.1' && !url.startsWith(sampleHost)) others.push(url)
  })
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => {
    expect(others).toEqual([])
    expect(errors).toEqual([])
  }
}

async function chooseSound(page: Page, track: string, sound: string) {
  await page.getByRole('button', { name: track, exact: true }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  if (!await inspector.isVisible()) await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await inspector.getByLabel('Sound').selectOption(sound)
}

async function exportWav(page: Page, content: 'mix' | 'track') {
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await dialog.getByLabel('Format').selectOption('wav')
  await dialog.getByLabel('Tracks').selectOption(content)
  await dialog.getByLabel('Normalize').uncheck()
  return dialog
}

function peak(page: Page, bytes: Buffer) {
  return page.evaluate(async data => {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer)
    return buffer.getChannelData(0).reduce((top, value) => Math.max(top, Math.abs(value)), 0)
  }, bytes.toString('base64'))
}

test('a sampled instrument asks first, and Not now keeps its track silent without a request', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page)
  await chooseSound(page, 'Glass Keys', 'marimba')
  const dialog = page.getByRole('dialog', { name: 'Load sampled instruments?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('#sounds-uses')).toHaveText('This project uses marimba.')
  await expect(dialog.getByRole('link', { name: 'Versilian Community Sample Library' })).toHaveAttribute('href', 'https://github.com/sgossner/VCSL')
  await expect(dialog.locator('#sounds-packs')).toContainText('CC0 1.0')
  await dialog.getByRole('button', { name: 'Not now' }).click()
  await expect(dialog).toBeHidden()

  const note = page.locator('#sounds-note')
  await expect(note).toContainText('Marimba is not loaded, so its track stays silent.')
  // Play does not ask again after Not now.
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect(dialog).toBeHidden()
  await page.locator('#stop').click()
  expect(requests).toEqual([])
  check()
})

test('allowed sounds load from the sample host without cookies, play and export', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page)
  await chooseSound(page, 'Glass Keys', 'piano')
  await page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()
  await expect(page.locator('#sounds-note')).toBeHidden()
  // The map, then one file per note.
  expect(requests.map(request => request.url()).sort()).toEqual([packs.piano.map, ...['C3', 'C4'].map(note => packs.piano.base + `Test/piano ${note}.wav`.replace(' ', '%20'))].sort())
  for (const request of requests) {
    const headers = await request.allHeaders()
    expect(headers.cookie).toBeUndefined()
    expect(headers.referer).toBeUndefined()
  }
  await page.locator('#settings summary').click()
  await expect(page.locator('#network-option')).toBeChecked()
  await page.keyboard.press('Escape')

  // The selected piano track exports as sound, and a new sampled drum loads without asking again.
  const dialog = await exportWav(page, 'track')
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  expect(await peak(page, readFileSync(await (await saved).path()))).toBeGreaterThan(0.05)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await page.locator('#browser-toggle').click()
  await page.getByRole('button', { name: 'Add Clap track' }).click()
  await expect.poll(() => requests.some(request => request.url().endsWith('Test/clap.wav'))).toBe(true)
  await expect(page.getByRole('dialog', { name: 'Load sampled instruments?' })).toBeHidden()
  await expect(page.locator('#sounds-note')).toBeHidden()

  // The project reopens with its sounds loading at once, without asking.
  const before = requests.length
  await page.reload()
  await expect.poll(() => requests.length).toBeGreaterThan(before)
  await expect(page.locator('#sounds-note')).toBeHidden()
  await expect(page.getByRole('dialog', { name: 'Load sampled instruments?' })).toBeHidden()
  check()
})

test('an export with a sampled instrument fails with a message when the host cannot be reached', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page, true)
  await chooseSound(page, 'Sub Bass', 'bassdrum1')
  await page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()
  await expect(page.locator('#error')).toHaveText(/Could not load the Versilian Community Sample Library list from strudel\.b-cdn\.net/)
  await expect(page.locator('#sounds-note')).toContainText('Bass drum is not loaded')

  const dialog = await exportWav(page, 'mix')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(dialog.getByRole('status')).toHaveText('Load the sampled instruments to export them, or give their tracks a synth.')
  expect(requests.length).toBeGreaterThan(1)
  check()
})
