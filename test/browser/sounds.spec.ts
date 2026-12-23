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
    [item.name, item.pitched ? Object.fromEntries(['C3', 'C4', 'C5'].map(key => [key, [`Test/${item.name} ${key}.wav`]])) : [`Test/${item.name}.wav`]])))
}

type Host = { mode: 'serve' | 'refuse' | 'hold' | 'no C5' }

/** Serve the sample host from fixtures, refuse it, hold every file or refuse the C5 keys. Returns every request. */
async function serveSamples(page: Page, host: Host = { mode: 'serve' }) {
  const requests: Request[] = []
  const wav = tone()
  await page.route(sampleHost + '**', route => {
    const request = route.request()
    requests.push(request)
    if (host.mode === 'refuse') return route.abort('connectionrefused')
    const url = request.url()
    const headers = { 'access-control-allow-origin': '*' }
    if (url === packs.vcsl.map) return route.fulfill({ headers, contentType: 'application/json', body: mapOf('vcsl') })
    if (url === packs.piano.map) return route.fulfill({ headers, contentType: 'application/json', body: mapOf('piano') })
    if (host.mode === 'hold') return
    if (host.mode === 'no C5' && url.endsWith('C5.wav')) return route.abort('connectionrefused')
    return route.fulfill({ headers, contentType: 'audio/wav', body: wav })
  })
  return requests
}

const pianoFiles = (requests: Request[]) => requests.map(request => request.url()).filter(url => url.startsWith(packs.piano.base)).sort()
const pianoKeys = (...keys: string[]) => keys.map(key => packs.piano.base + `Test/piano%20${key}.wav`)
const allow = (page: Page) => page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()

async function hearOutput(page: Page) {
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
}

async function open(page: Page) {
  const others: string[] = []
  const errors: string[] = []
  const own = new URL(test.info().project.use.baseURL!).origin
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const url = request.url()
    // The site's own files may come from any host it is served on, such as a preview or the published site.
    if (/^https?:/.test(url) && new URL(url).origin !== own && !url.startsWith(sampleHost)) others.push(url)
  })
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return async (failed = false) => {
    expect(others).toEqual([])
    expect(errors).toEqual([])
    if (!failed) await expect(page.locator('#error')).toBeHidden()
  }
}

async function importSource(page: Page, title: string, source: string) {
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: title + '.strudel', mimeType: 'text/plain', buffer: Buffer.from(source) })
  await expect(page.locator('#title')).toHaveText(title)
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
  await check()
})

test('allowed sounds load from the sample host without cookies, play and export', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page)
  await chooseSound(page, 'Glass Keys', 'piano')
  await page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()
  await expect(page.locator('#sounds-note')).toBeHidden()
  // The map, then only the keys closest to the notes of Glass Keys, B3 to A5.
  expect(requests.map(request => request.url()).sort()).toEqual([packs.piano.map, ...['C4', 'C5'].map(key => packs.piano.base + `Test/piano%20${key}.wav`)].sort())
  for (const request of requests) {
    const headers = await request.allHeaders()
    expect(headers.cookie).toBeUndefined()
    expect(headers.referer).toBeUndefined()
  }
  await page.locator('#settings summary').click()
  await page.locator('#open-settings').click()
  await page.locator('#sounds-tab').click()
  await expect(page.locator('#network-option')).toBeChecked()
  await page.keyboard.press('Escape')

  // The selected piano track exports as sound, and a new sampled drum loads without asking again.
  const dialog = await exportWav(page, 'track')
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  expect(await peak(page, readFileSync(await (await saved).path()))).toBeGreaterThan(0.05)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // Sub Bass on the piano, C3 down to B2, needs only the C3 key, and asks nothing.
  await chooseSound(page, 'Sub Bass', 'piano')
  await expect.poll(() => requests.map(request => request.url()).filter(url => url.startsWith(packs.piano.base)).sort())
    .toEqual(['C3', 'C4', 'C5'].map(key => packs.piano.base + `Test/piano%20${key}.wav`))
  await expect(page.getByRole('dialog', { name: 'Load sampled instruments?' })).toBeHidden()
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()

  // Live playback plays the piano too.
  await page.getByRole('button', { name: 'Solo Glass Keys' }).click()
  await page.locator('#play').click()
  await hearOutput(page)
  await page.locator('#stop').click()

  await page.locator('#browser-toggle').click()
  await page.getByRole('button', { name: 'Add Clap track' }).click()
  await expect.poll(() => requests.some(request => request.url().endsWith('Test/clap.wav'))).toBe(true)
  await expect(page.getByRole('dialog', { name: 'Load sampled instruments?' })).toBeHidden()
  await expect(page.locator('#sounds-note')).toBeHidden()
  // A drum's first step plays its recording as is, on c2.
  await page.locator('#browser-close').click()
  await page.locator('#steps button').first().click()
  await expect(page.locator('#steps button').first()).toHaveText(/c2$/)

  // The project reopens with its sounds loading at once, without asking.
  const before = requests.length
  await page.reload()
  await expect.poll(() => requests.length).toBeGreaterThan(before)
  await expect(page.locator('#sounds-note')).toBeHidden()
  await expect(page.getByRole('dialog', { name: 'Load sampled instruments?' })).toBeHidden()
  await check()
})

test('Play asks first, then starts without waiting for the recordings', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page, { mode: 'hold' })
  await importSource(page, 'Felt', readFileSync('src/project/glass-prelude.strudel', 'utf8').replace('.s("triangle")', '.s("piano")').replace('// Glass Prelude', '// Felt'))
  await expect(page.locator('#sounds-note')).toContainText('Grand piano is not loaded')
  expect(requests).toEqual([])
  await page.locator('#play').click()
  await page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  await expect(page.locator('#sounds-note')).toContainText('Loading sampled instruments… 0 of 2 files')
  await hearOutput(page)
  await page.locator('#stop').click()
  await check()
})

test('an export with a sampled instrument fails with a message when the host cannot be reached', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page, { mode: 'refuse' })
  await chooseSound(page, 'Sub Bass', 'bassdrum1')
  await page.getByRole('dialog', { name: 'Load sampled instruments?' }).getByRole('button', { name: 'Load sounds' }).click()
  await expect(page.locator('#error')).toHaveText(/Could not load the Versilian Community Sample Library list from strudel\.b-cdn\.net/)
  await expect(page.locator('#sounds-note')).toContainText('Bass drum is not loaded')

  const dialog = await exportWav(page, 'mix')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(dialog.getByRole('status')).toHaveText('Load the sampled instruments to export them, or give their tracks a synth.')
  expect(requests.length).toBeGreaterThan(1)
  await check(true)
})

test('notes that only play on a later loop load their recordings too', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page)
  // Nine notes over an eight-bar project: c5 first plays in bar 1 of the second loop.
  await importSource(page, 'Loops', '// Loops\nsetcpm(30)\nstack(\n  // Keys\n  note("<c3 d3 e3 f3 g3 a3 b3 c4 c5>").s("piano")\n)\n')
  await page.locator('#sounds-load').click()
  await allow(page)
  await expect(page.locator('#sounds-note')).toBeHidden()
  expect(pianoFiles(requests)).toEqual(pianoKeys('C3', 'C4', 'C5'))
  await check()
})

test('a key that fails leaves its notes on the nearest recording, and Load sounds tries again', async ({ page }) => {
  const check = await open(page)
  const host: Host = { mode: 'no C5' }
  const requests = await serveSamples(page, host)
  await chooseSound(page, 'Glass Keys', 'piano')
  await allow(page)
  await expect(page.locator('#error')).toHaveText(/Could not load grand piano from strudel\.b-cdn\.net/)
  await expect(page.locator('#sounds-note')).toContainText('Some notes of grand piano play from the nearest recording until theirs loads.')
  await page.getByRole('button', { name: 'Solo Glass Keys' }).click()
  await page.locator('#play').click()
  await hearOutput(page)
  await page.locator('#stop').click()

  host.mode = 'serve'
  await page.locator('#sounds-load').click()
  await expect(page.locator('#sounds-note')).toBeHidden()
  // C5 failed when allowed and again on Play, which tries once more, then loaded on Load sounds.
  expect(pianoFiles(requests)).toEqual(pianoKeys('C4', 'C5', 'C5', 'C5'))
  await check(true)
})

test('a track with a sampled instrument freezes from the recordings that are here', async ({ page }) => {
  const check = await open(page)
  const requests = await serveSamples(page)
  await importSource(page, 'Ice', '// Ice\nsetcpm(30)\nstack(\n  // Keys\n  note("<[c4 e4 c4 e4 c4 e4 c4 e4]>").s("piano").gain(0.8)\n)\n')
  await page.locator('.track').getByRole('button', { name: 'Keys', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Freeze track' }).click()
  await allow(page)
  await expect(page.locator('.track-name')).toHaveAttribute('aria-description', 'Frozen')
  // The copy that renders gets the files from the page.
  expect(new Set(requests.map(request => request.url())).size).toBe(requests.length)
  await page.getByRole('button', { name: 'Audio load', exact: true }).click()
  await page.locator('#play').click()
  await hearOutput(page)
  await expect(page.locator('#load-voices')).toHaveText('0 of 48')
  await check()
})
