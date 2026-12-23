import { test, expect, type Page } from '@playwright/test'

type Scope = { reverbs(): number, peak(): number }

// Counts the reverbs that lead somewhere, and listens to what reaches the speakers.
async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const open = new Set<AudioNode>()
    const { connect, disconnect } = AudioNode.prototype
    let meter: AnalyserNode | undefined
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      const live = this.context instanceof AudioContext
      if (live && this instanceof ConvolverNode) open.add(this)
      if (live && args[0] instanceof AudioDestinationNode && this instanceof GainNode) {
        // SuperDough's timers lead to the speakers too, so one meter adds up everything that does.
        meter ??= new AnalyserNode(this.context, { fftSize: 4096 })
        ;(connect as (node: AudioNode) => AudioNode).call(this, meter)
      }
      return (connect as (...args: unknown[]) => unknown).apply(this, args)
    } as typeof AudioNode.prototype.connect
    AudioNode.prototype.disconnect = function (this: AudioNode, ...args: unknown[]) {
      if (!args.length) open.delete(this)
      return (disconnect as (...args: unknown[]) => void).apply(this, args)
    } as typeof AudioNode.prototype.disconnect
    Object.assign(window, {
      reverbs: () => open.size,
      peak() {
        const samples = new Float32Array(4096)
        meter?.getFloatTimeDomainData(samples)
        return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
      },
    } satisfies Scope)
  })
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return async () => {
    expect(errors).toEqual([])
    await expect(page.locator('#error')).toBeHidden()
  }
}

async function load(page: Page, source: string) {
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: 'Rooms.strudel', mimeType: 'text/plain', buffer: Buffer.from(source) })
  await expect(page.locator('#title')).toHaveText('Rooms')
}

const reverbs = (page: Page) => page.evaluate(() => (window as unknown as Scope).reverbs())
const peak = (page: Page) => page.evaluate(() => (window as unknown as Scope).peak())
const hit = (name: string, orbit: number, rest = '') =>
  `  // ${name}\n  note("<[c4 ~ ~ ~ ~ ~ ~ ~ c4 ~ ~ ~ ~ ~ ~ ~]>").s("triangle")\n    .attack(0.001).decay(0.05).sustain(0).release(0.01).gain(1.5).orbit(${orbit})${rest}`
const project = (...tracks: string[]) => `// Rooms\nsetcpm(12)\nstack(\n${tracks.join(',\n\n')}\n)\n`

test('tracks with the same space share one reverb, one that Pump lowers keeps its own, and Stop is silent', async ({ page }) => {
  const check = await open(page)
  await load(page, project(
    hit('One', 1, '.room(0.9).roomsize(8)'), hit('Two', 2, '.room(0.9).roomsize(8)'), hit('Small', 3, '.room(0.9).roomsize(1)'),
    hit('Lowered', 4, '.room(0.9).roomsize(8)'), hit('Kick', 5, '.duckorbit(4).duckdepth(0.5)')))
  for (let pass = 0; pass < 2; pass++) {
    await page.locator('#play').click()
    await expect.poll(() => reverbs(page)).toBe(3)
    // The notes last 60 ms and come every 2.5 seconds, so a second after one only its reverb is left. SuperDough makes a
    // long reverb as playback starts, which can take longer than the first note lasts, so this listens after the second.
    await expect(page.locator('#position')).toHaveText(/^01\.4\./)
    expect(await peak(page)).toBeGreaterThan(0.001)
    await page.locator('#stop').click()
    await expect.poll(() => reverbs(page)).toBe(0)
    await page.waitForTimeout(200)
    expect(await peak(page)).toBeLessThan(0.0001)
  }
  await check()
})

test('a new size while playing opens another reverb, and the same size again shares it', async ({ page }) => {
  const check = await open(page)
  await load(page, project(hit('One', 1, '.room(0.9).roomsize(2)'), hit('Two', 2, '.room(0.9).roomsize(2)')))
  await page.locator('#play').click()
  await expect.poll(() => reverbs(page)).toBe(1)
  await page.locator('#choices').getByRole('button', { name: 'Aura', exact: true }).click()
  const size = page.getByRole('slider', { name: 'Aura Size' })
  await size.press('ArrowDown')
  await expect.poll(() => reverbs(page)).toBe(2)
  // The reverb that is left rings out first.
  await page.locator('#undo').click()
  await expect.poll(() => reverbs(page), { timeout: 15_000 }).toBe(1)
  await check()
})
