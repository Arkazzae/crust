import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

// Glass Prelude runs at setcpm(26): eight cycles last 8 / (26 / 60) seconds.
const loop = 8 / (26 / 60)

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => expect(errors).toEqual([])
}

type Options = { format?: string, quality?: string, rate?: string, content?: string, loops?: string, tail?: string }

async function exportFile(page: Page, options: Options = {}) {
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await expect(dialog).toBeVisible()
  if (options.format) await dialog.getByLabel('Format').selectOption(options.format)
  if (options.quality) await dialog.getByLabel('Quality').selectOption(options.quality)
  if (options.rate) await dialog.getByLabel('Sample rate').selectOption(options.rate)
  if (options.content) await dialog.getByLabel('Tracks').selectOption(options.content)
  if (options.loops) await dialog.getByLabel('Loops').fill(options.loops)
  if (options.tail) await dialog.getByLabel('Tail (seconds)').fill(options.tail)
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  const download = await saved
  await expect(dialog.getByRole('status')).toHaveText(/^Exported/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }
}

// Decode in the browser, as a player would, at 48 kHz.
function decode(page: Page, bytes: Buffer) {
  return page.evaluate(async data => {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer)
    let peak = 0
    let opening = 0
    // Normalizing looks at both channels, and the reverb can put the loudest sample on either side.
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) {
        peak = Math.max(peak, Math.abs(samples[i]))
        if (i < 48000) opening = Math.max(opening, Math.abs(samples[i]))
      }
    }
    return { seconds: buffer.duration, channels: buffer.numberOfChannels, peak, opening }
  }, bytes.toString('base64'))
}

async function playsAgain(page: Page) {
  await page.keyboard.press('Space')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')
  const before = await page.locator('#position').innerText()
  await expect(page.locator('#position')).not.toHaveText(before)
  await page.locator('#mixer-toggle').click()
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.01)
  await page.keyboard.press('Space')
}

test('a WAV export before the first Play holds the whole loop, and playback still works', async ({ page }) => {
  const check = await open(page)
  const { name, bytes } = await exportFile(page, { tail: '1' })
  expect(name).toBe('Glass Prelude.wav')
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.readUInt16LE(22)).toBe(2)
  expect(bytes.readUInt32LE(24)).toBe(48000)
  expect(bytes.readUInt16LE(34)).toBe(24)
  expect(bytes.readUInt32LE(40)).toBe(Math.ceil((loop + 1) * 48000) * 2 * 3)
  const audio = await decode(page, bytes)
  expect(audio.seconds).toBeCloseTo(loop + 1, 2)
  expect(audio.opening).toBeGreaterThan(0.01)
  // Normalized to -1 dBFS.
  expect(audio.peak).toBeGreaterThan(0.85)
  expect(audio.peak).toBeLessThan(0.9)
  await playsAgain(page)
  check()
})

test('exporting while playing stops playback, and FLAC, MP3 and Opus decode', async ({ page }) => {
  // Three renders and encodes take 20 to 30 seconds beside the other specs.
  test.slow()
  const check = await open(page)
  await page.keyboard.press('Space')
  await expect(page.locator('#play')).toHaveAccessibleName('Pause')

  const flac = await exportFile(page, { format: 'flac', quality: '16', rate: '44100', tail: '0' })
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  expect(flac.name).toBe('Glass Prelude.flac')
  expect(flac.bytes.toString('ascii', 0, 4)).toBe('fLaC')
  expect((await decode(page, flac.bytes)).seconds).toBeCloseTo(loop, 2)

  const mp3 = await exportFile(page, { format: 'mp3', quality: '192', rate: '44100', tail: '0.5' })
  expect(mp3.name).toBe('Glass Prelude.mp3')
  const decoded = await decode(page, mp3.bytes)
  expect(Math.abs(decoded.seconds - loop - 0.5)).toBeLessThan(0.1)
  expect(decoded.opening).toBeGreaterThan(0.01)

  const format = page.locator('#export-format option[value=opus]')
  if (await format.isEnabled()) {
    const opus = await exportFile(page, { format: 'opus', quality: '128', tail: '0.5' })
    expect(opus.name).toBe('Glass Prelude.opus')
    expect(opus.bytes.toString('ascii', 0, 4)).toBe('OggS')
    const audio = await decode(page, opus.bytes)
    expect(audio.seconds).toBeCloseTo(loop + 0.5, 1)
    expect(audio.opening).toBeGreaterThan(0.01)
  }
  await playsAgain(page)
  check()
})

test('stems and MIDI hold one part per track', async ({ page }) => {
  const check = await open(page)
  const stems = await exportFile(page, { content: 'stems', quality: '16', tail: '0' })
  expect(stems.name).toBe('Glass Prelude stems.zip')
  const files = unzipSync(new Uint8Array(stems.bytes))
  expect(Object.keys(files)).toHaveLength(5)
  expect(Object.keys(files)[0]).toMatch(/^01 .+\.wav$/)
  for (const data of Object.values(files)) {
    expect(Buffer.from(data).toString('ascii', 8, 12)).toBe('WAVE')
    expect(Buffer.from(data).readUInt32LE(40)).toBe(Math.ceil(loop * 48000) * 2 * 2)
  }

  const midi = await exportFile(page, { format: 'midi', loops: '2' })
  expect(midi.name).toBe('Glass Prelude.mid')
  expect(midi.bytes.toString('ascii', 0, 4)).toBe('MThd')
  expect(midi.bytes.readUInt16BE(10)).toBe(6)
  await playsAgain(page)
  check()
})

test('cancelling a long export leaves playback ready', async ({ page }) => {
  const check = await open(page)
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await dialog.getByLabel('Loops').fill('16')
  await expect(dialog.getByText(/128 bars at 104 BPM/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(dialog.getByLabel('Format')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByRole('status')).toHaveText('Export cancelled.')
  await expect(dialog.getByLabel('Format')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await playsAgain(page)
  check()
})
