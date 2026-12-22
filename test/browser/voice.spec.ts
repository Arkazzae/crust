import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const tracks = ['Pulse Drum', 'Sub Bass', 'Glass Keys', 'Cloud Pad', 'Soft Pluck']
// Glass Prelude plays at 104 BPM, four beats to the bar.
const bar = 240 / 104

// The microphone hears what Crust plays, 100 ms late, as a mic beside the speakers would. Each stream it hands out
// is kept, to see that recording closes it.
async function loopback(page: Page) {
  await page.addInitScript(() => {
    const scope = window as unknown as { streams: MediaStream[], denied?: boolean }
    scope.streams = []
    const Native = window.AudioContext
    const connect = AudioNode.prototype.connect as (this: AudioNode, target: AudioNode) => AudioNode
    const taps = new WeakMap<BaseAudioContext, { input: GainNode, delay: DelayNode }>()
    let latest: AudioContext | undefined
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options)
        latest = this
      }
    }
    function tap(context: BaseAudioContext) {
      let found = taps.get(context)
      if (!found) {
        const input = new GainNode(context)
        const delay = new DelayNode(context, { delayTime: 0.1, maxDelayTime: 1 })
        connect.call(input, delay)
        found = { input, delay }
        taps.set(context, found)
      }
      return found
    }
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      const result = (connect as (...args: unknown[]) => unknown).apply(this, args)
      if (args[0] instanceof AudioDestinationNode && this.context instanceof Native) connect.call(this, tap(this.context).input)
      return result
    } as typeof AudioNode.prototype.connect
    // On the prototype, because WebKit can make the object anew and lose what was set on it.
    MediaDevices.prototype.getUserMedia = async () => {
      if (scope.denied) throw new DOMException('Permission denied', 'NotAllowedError')
      if (!latest) throw new DOMException('No input', 'NotFoundError')
      const destination = new MediaStreamAudioDestinationNode(latest)
      connect.call(tap(latest).delay, destination)
      scope.streams.push(destination.stream)
      return destination.stream
    }
    MediaDevices.prototype.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'loop', groupId: 'loop', label: 'Loopback' }] as MediaDeviceInfo[]
  })
}

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await loopback(page)
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return async () => {
    expect(errors).toEqual([])
    await expect(page.locator('#error')).toBeHidden()
  }
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

/** Every input Crust opened has been closed. */
const closed = (page: Page) => page.evaluate(() =>
  (window as unknown as { streams: MediaStream[] }).streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))

/** The samples of a 24-bit PCM WAV file, as numbers from -1 to 1, with its rate and channels. */
function readWav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('RIFF')
  const channels = view.getUint16(22, true)
  const rate = view.getUint32(24, true)
  expect(view.getUint16(34, true)).toBe(24)
  const size = view.getUint32(40, true)
  const frames = size / 3 / channels
  const samples = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    const at = 44 + i * 3 * channels
    const value = (view.getUint8(at) | view.getUint8(at + 1) << 8 | view.getInt8(at + 2) << 16) / 2 ** 23
    samples[i] = value
  }
  return { channels, rate, samples }
}

/** The first frame from a beat on where the take reaches a third of the loudest it gets around that beat. */
function onset(samples: Float32Array, at: number, rate: number) {
  const from = Math.max(0, Math.round(at - rate * 0.03))
  const to = Math.min(samples.length, Math.round(at + rate * 0.06))
  let peak = 0
  for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(samples[i]))
  for (let i = from; i < to; i++) if (Math.abs(samples[i]) >= peak / 3) return { frame: i, peak }
  return { frame: -1, peak }
}

test('an audio take measures the latency, records two bars on the beat and becomes one track that undo removes', async ({ page, browserName }) => {
  test.slow()
  const check = await open(page)
  // On a page that stalls for a moment, Strudel's scheduler leaves out what is already late, and says so.
  let late = 0
  page.on('console', message => { if (message.text().includes('skip query: too late')) late++ })
  // Only the clicks play, so the take holds nothing else.
  for (const track of tracks) await page.getByRole('button', { name: `Mute ${track}` }).click()
  // A loop over bar 3 alone does not hold back a take of two bars.
  const ruler = (await page.locator('#seek').boundingBox())!
  await page.mouse.click(ruler.x + ruler.width * 2.5 / 8, ruler.y + ruler.height * 0.7, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Loop bar 3', exact: true }).click()
  await page.getByRole('button', { name: 'Record audio' }).click()
  const dialog = page.getByRole('dialog', { name: 'Record audio' })
  await expect(dialog.getByText('From bar 3, after a bar of clicks, into a new track.')).toBeVisible()
  await expect(dialog.getByLabel('Input')).toHaveValue('loop')
  await expect(page.locator('#voice-state')).toHaveText('Crust does not play the input back. Wear headphones to hear the project while you record.')

  await dialog.getByRole('button', { name: 'Measure latency' }).click()
  await expect(page.locator('#voice-state')).toHaveText(/^Measured \d+ ms\. Now wear headphones to record\.$/, { timeout: 10_000 })
  const measured = Number((await page.locator('#voice-state').textContent())!.match(/\d+/)![0])
  // The loop adds 100 ms, and the browser's own way from the mix to the input a little more.
  expect(measured).toBeGreaterThanOrEqual(100)
  expect(measured).toBeLessThan(250)
  await expect(page.locator('#voice-latency-value')).toHaveText(`${measured} ms`)

  await dialog.getByLabel('Bars').fill('2')
  await dialog.getByLabel('Bars').press('Tab')
  await dialog.getByRole('checkbox', { name: 'Click on every beat while recording' }).check()
  late = 0
  await dialog.getByRole('button', { name: 'Record 2 bars' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('#position')).toHaveText(/^Count [1-4]$/)
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#position')).toHaveText(/^04\./, { timeout: 10_000 })
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 2 bars on Take, from bar 3.', { timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#play')).toHaveAccessibleName('Play')
  await expect(page.locator('#position')).toHaveText('03.1.1')
  expect(await closed(page)).toBe(true)

  // A new track plays the take once, from the first step of bar 3.
  const text = await download(page)
  const added = text.split('\n').filter(line => !demo.includes(line))
  const notes = added.join('\n').match(/note\("<(.*?)>"\)\.s\("take"\)/)![1].match(/\[[^\]]*\]/g)!
  expect(notes).toHaveLength(8)
  notes.forEach((steps, i) => {
    const tokens = steps.slice(1, -1).split(' ')
    expect(tokens.filter(token => token !== '~')).toEqual(i === 2 ? ['c2'] : [])
    if (i === 2) expect(tokens[0]).toBe('c2')
  })
  // The track before it gains a comma, and nothing else changes.
  expect(added[0]).toBe('    .distort(0.06).crush(12).postgain(0.77),')
  expect(added[1]).toBe('  // Take')

  // The take lasts two bars to the frame, and each beat's click lands on its beat.
  await page.locator('#settings summary').click()
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export with samples (.zip)' }).click()
  const files = unzipSync(readFileSync(await (await saved).path()))
  const wav = readWav(files['samples/take/take.wav'])
  expect(wav.channels).toBe(1)
  expect(wav.samples.length).toBe(Math.round(2 * bar * wav.rate))
  const offsets: number[] = []
  for (let beat = 1; beat < 8; beat++) {
    const at = beat * bar / 4 * wav.rate
    const found = onset(wav.samples, at, wav.rate)
    if (browserName !== 'chromium' && late && found.peak < 0.05) continue
    expect(found.peak).toBeGreaterThan(0.05)
    offsets.push((found.frame - at) / wav.rate * 1000)
  }
  expect(offsets.length).toBeGreaterThan(3)
  for (const offset of offsets) expect(Math.abs(offset), offsets.map(value => value.toFixed(1)).join(' ms, ')).toBeLessThan(5)

  await page.locator('#undo').click()
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)

  // Another take keeps the first one's file for redo, under its own name.
  await page.getByRole('button', { name: 'Record audio' }).click()
  await expect(dialog.getByLabel('Input')).toHaveValue('loop')
  await dialog.getByLabel('Bars').fill('1')
  await dialog.getByLabel('Bars').press('Tab')
  await dialog.getByRole('button', { name: 'Record 1 bar' }).click()
  await expect(page.locator('#live-hint-text')).toHaveText('Recorded 1 bar on Take 2, from bar 3.', { timeout: 20_000 })
  expect(await download(page)).toContain('.s("take_2")')
  await expect.poll(() => closed(page)).toBe(true)
  await check()
})

test('a take stopped in its count-in changes nothing, unheard clicks say so, and a refused microphone says how to allow it',
  async ({ page }) => {
    const check = await open(page)
    await page.getByRole('button', { name: 'Record audio' }).click()
    const dialog = page.getByRole('dialog', { name: 'Record audio' })
    await expect(dialog.getByLabel('Input')).toHaveValue('loop')
    await expect(dialog.getByText('From bar 1, after a bar of clicks, into a new track.')).toBeVisible()
    await expect(page.locator('#voice-latency-value')).toHaveText(/^\d+ ms, reported by the browser$/)
    await dialog.getByRole('button', { name: /^Record \d+ bars?$/ }).click()
    await expect(page.locator('#position')).toHaveText(/^Count [1-4]$/)
    await page.keyboard.press('Escape')
    await expect(page.locator('#live-hint-text')).toHaveText('Recording stopped during the count-in, so nothing changed.')
    await expect(page.locator('#play')).toHaveAccessibleName('Play')
    await expect(page.locator('#position')).toHaveText('01.1.1')
    await expect(page.locator('#undo')).toBeDisabled()
    await expect.poll(() => closed(page)).toBe(true)

    // With the volume down the speakers play nothing for the input to hear.
    await page.getByRole('button', { name: 'Record audio' }).click()
    await expect(dialog.getByLabel('Input')).toHaveValue('loop')
    await page.evaluate(() => {
      const volume = document.getElementById('volume') as HTMLInputElement
      volume.value = '0'
      volume.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await dialog.getByRole('button', { name: 'Measure latency' }).click()
    await expect(page.locator('#voice-state')).toHaveText(
      'Crust did not hear the clicks clearly. Play them through speakers, turn the volume up and try again.', { timeout: 10_000 })
    await expect(page.locator('#voice-latency-value')).toHaveText(/reported by the browser$/)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => closed(page)).toBe(true)

    await page.evaluate(() => { (window as unknown as { denied: boolean }).denied = true })
    await page.getByRole('button', { name: 'Record audio' }).click()
    await expect(page.locator('#voice-state')).toHaveText(
      'This browser does not let Crust use the microphone. Allow it in the site settings, then try again.')
    await expect(dialog.getByRole('button', { name: /^Record/ })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Measure latency' })).toBeDisabled()
    await page.evaluate(() => { (window as unknown as { denied: boolean }).denied = false })
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect(dialog.getByLabel('Input')).toHaveValue('loop')
    await expect(dialog.getByRole('button', { name: /^Record/ })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect.poll(() => closed(page)).toBe(true)
    expect(await download(page)).toBe(demo)
    await check()
  })
