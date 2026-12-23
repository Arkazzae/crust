import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { devices } from '../../src/devices/devices.ts'
import { silence } from '../../src/devices/stretches.ts'

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => expect(errors).toEqual([])
}

async function importSource(page: Page, title: string, source: string) {
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import').click()
  await (await chooser).setFiles({ name: title + '.strudel', mimeType: 'text/plain', buffer: Buffer.from(source) })
  await expect(page.locator('#title')).toHaveText(title)
}

test('Pump names the track it lowers, keeps it through presets and flags an empty bus', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Pulse Drum', exact: true }).click()
  await page.getByRole('button', { name: 'Pump', exact: true }).click()
  await page.getByRole('button', { name: 'Pump power' }).click()
  const target = page.getByRole('slider', { name: 'Pump Target' })
  await expect(target).toHaveAttribute('aria-valuetext', 'Sub Bass, bus 1')
  await expect(page.locator('#readings [data-key=duckorbit] dd')).toHaveText('Sub Bass')
  await expect(page.locator('#expression')).toHaveText('.duckorbit(1).duckdepth(0.8).duckonset(0.005).duckattack(0.25)')

  await target.focus()
  await page.keyboard.press('ArrowUp')
  await expect(target).toHaveAttribute('aria-valuetext', 'Glass Keys, bus 2')
  await page.locator('#preset').selectOption('Hard pump')
  await expect(page.locator('#expression')).toHaveText('.duckorbit(2).duckdepth(1).duckonset(0.002).duckattack(0.18)')

  await target.focus()
  await page.keyboard.press('End')
  await expect(target).toHaveAttribute('aria-valuetext', 'Bus 15, no track plays on it')
  await expect(page.locator('#readings [data-key=duckorbit]')).toHaveClass(/warn/)
  await expect(page.locator('#readings [data-key=duckorbit] dd')).toHaveText('Empty bus 15')

  // A preset on a track without Pump switches it on with a target.
  await page.getByRole('button', { name: 'Glass Keys', exact: true }).click()
  await page.getByRole('button', { name: 'Pump', exact: true }).click()
  await expect(page.locator('#expression')).toHaveText('Off')
  await page.locator('#preset').selectOption('Gentle duck')
  await expect(page.locator('#expression')).toHaveText('.duckorbit(1).duckdepth(0.45).duckonset(0.01).duckattack(0.4)')
  await expect(target).toHaveAttribute('aria-valuetext', 'Sub Bass, bus 1')
  check()
})

// A pad holds each bar on orbit 1. A kick on every beat lowers orbit 1 with Pump. The kick comes first,
// so its first beat arrives before the pad has played on orbit 1.
const ducked = (kick: number) => `// Duck
setcpm(30)
stack(
  // Kick
  note("<[c2 ~ ~ ~ c2 ~ ~ ~ c2 ~ ~ ~ c2 ~ ~ ~]>").s("sbd").gain(${kick}).orbit(2)
    .duckorbit(1).duckdepth(1).duckonset(0.005).duckattack(0.3),
  // Pad
  note("<[c3 _ _ _ _ _ _ _ _ _ _ _ _ _ _ _]>").s("sawtooth").attack(0.001).sustain(1).release(0.01).gain(0.5).orbit(1)
)
`

/** Level just after each beat and just before the next one. A beat lasts half a second at setcpm(30). */
function beats(page: Page, bytes: Buffer) {
  return page.evaluate(async data => {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer)
    const samples = buffer.getChannelData(0)
    const rms = (from: number, to: number) => {
      let sum = 0
      for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) sum += samples[i] ** 2
      return Math.sqrt(sum / Math.round((to - from) * 48000))
    }
    return [0, 0.5, 1, 1.5].map(beat => [rms(beat + 0.02, beat + 0.06), rms(beat + 0.4, beat + 0.48)])
  }, bytes.toString('base64'))
}

async function exportDuck(page: Page, content: string) {
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await dialog.getByLabel('Format').selectOption('wav')
  await dialog.getByLabel('Tracks').selectOption(content)
  await dialog.getByLabel('Tail (seconds)').fill('0')
  await dialog.getByLabel('Normalize').uncheck()
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  const bytes = readFileSync(await (await saved).path())
  await expect(dialog.getByRole('status')).toHaveText(/^Exported/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  return bytes
}

test('a full mix dips from the first beat, even when the trigger comes before its target', async ({ page }) => {
  const check = await open(page)
  // A silent kick still lowers the pad.
  await importSource(page, 'Duck', ducked(0))
  for (const [dip, swell] of await beats(page, await exportDuck(page, 'mix'))) {
    expect(dip).toBeLessThan(0.01)
    expect(swell).toBeGreaterThan(0.05)
  }
  check()
})

test('a muted track is not heard and still lowers its target while the project plays', async ({ page }) => {
  const check = await open(page)
  await importSource(page, 'Duck', ducked(1))
  /** The quietest and the loudest the meter gets over two seconds, once the first notes have played. */
  const range = () => page.evaluate(async () => {
    const meter = document.querySelector<HTMLElement>('.meter i')!
    const levels: number[] = []
    const start = performance.now()
    while (performance.now() - start < 2000) {
      await new Promise(requestAnimationFrame)
      levels.push(new DOMMatrix(getComputedStyle(meter).transform).a)
    }
    return [Math.min(...levels), Math.max(...levels)]
  })
  await page.getByRole('button', { name: 'Mute Kick' }).click()
  await page.locator('#play').click()
  await expect.poll(async () => (await range())[1]).toBeGreaterThan(0.6)
  const [low, high] = await range()
  expect(high - low).toBeGreaterThan(0.3)
  // With both muted nothing is left to hear.
  await page.getByRole('button', { name: 'Mute Pad' }).click()
  await expect.poll(async () => (await range())[1]).toBeLessThan(0.05)
  check()
})

test('a selected-track export keeps the dips from Pump on another track, without its sound', async ({ page }) => {
  const check = await open(page)
  await importSource(page, 'Duck', ducked(1))
  await page.getByRole('button', { name: 'Pad', exact: true }).click()
  for (const [dip, swell] of await beats(page, await exportDuck(page, 'track'))) {
    expect(dip).toBeLessThan(0.01)
    expect(swell).toBeGreaterThan(0.05)
  }
  check()
})

// SuperDough plays 48 voices at once and ends the oldest one to start another. The hats play 64 notes, four at a time.
const held = `// Held
setcpm(30)
stack(
  // Pad
  note("<[c3 _ _ _ _ _ _ _ _ _ _ _ _ _ _ _]>").s("sawtooth").attack(0.001).sustain(1).release(0.01).gain(0.5).orbit(1),
  // Hats
  note("<[${Array(16).fill('[c5,e5,g5,b5]').join(' ')}]>").s("sine").decay(0.02).sustain(0).gain(0.001).orbit(2)
)
`

test('an export holds a long note while more notes than the voice limit come and go', async ({ page }) => {
  const check = await open(page)
  await importSource(page, 'Held', held)
  const levels = (await beats(page, await exportDuck(page, 'mix'))).flat()
  for (const level of levels) expect(level).toBeGreaterThan(0.05)
  check()
})

// A short note once a bar, so what is heard between two of them is the space alone.
const spacious = (size: string) => `// Space
setcpm(30)
stack(
  // Tick
  note("<[c4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]>").s("sine").decay(0.05).sustain(0).release(0.02).room(0.9)${size}
)
`

test('a short export has its reverb from the first note, and a larger space rings longer', async ({ page }) => {
  const check = await open(page)
  const levels: number[][][] = []
  for (const size of ['.roomsize(0.3)', '', '.roomsize(8)']) {
    await importSource(page, 'Space', spacious(size))
    levels.push(await beats(page, await exportDuck(page, 'mix')))
  }
  const [small, usual, large] = levels
  // Just before the second beat, then just before the fourth.
  expect(small[0][1]).toBeLessThan(1e-4)
  expect(usual[0][1]).toBeGreaterThan(1e-3)
  expect(large[3][1]).toBeGreaterThan(usual[3][1] * 10)
  check()
})

/** The level between two beats of each bar, where only echo and space are heard. A bar lasts two seconds. */
function rings(page: Page, bytes: Buffer, from: number, to: number) {
  return page.evaluate(async ({ data, from, to }) => {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const samples = (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer)).getChannelData(0)
    return Array.from({ length: Math.floor(samples.length / 96000) }, (_, bar) => {
      const part = samples.slice((bar * 2 + from) * 48000, (bar * 2 + to) * 48000)
      return Math.sqrt(part.reduce((sum, value) => sum + value ** 2, 0) / part.length)
    })
  }, { data: bytes.toString('base64'), from, to })
}

test('an export changes the space and the echo in their own bars, and changes them back', async ({ page }) => {
  const check = await open(page)
  const bars = `"<${Array(4).fill('[c4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]').join(' ')}>"`
  await importSource(page, 'Space', spacious('.roomsize("<0.2 8 0.2@2>")').replace('"<[c4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]>"', bars))
  const space = await rings(page, await exportDuck(page, 'mix'), 0.6, 0.9)
  expect(space[0]).toBeLessThan(1e-4)
  expect(space[1]).toBeGreaterThan(1e-3)
  // Three bars of echo at 0.25, 0.6 and 0.25 seconds. The first repeat is where each of them says.
  await importSource(page, 'Echo', `// Echo
setcpm(30)
note(${bars}).s("sine").decay(0.05).sustain(0).release(0.02).delay(0.6).delaytime("<0.25 0.6 0.25 0.6>").delayfeedback(0.05)
`)
  const echo = await exportDuck(page, 'mix')
  const soon = await rings(page, echo, 0.26, 0.31)
  const late = await rings(page, echo, 0.61, 0.66)
  for (const bar of [0, 2]) expect(soon[bar], `bar ${bar + 1}`).toBeGreaterThan(late[bar] * 5)
  for (const bar of [1, 3]) expect(late[bar], `bar ${bar + 1}`).toBeGreaterThan(soon[bar] * 5)
  check()
})

test('a bar where the effects are off sounds like a track without them', async ({ page }) => {
  const check = await open(page)
  // Every effect but Press, whose compressor delays the sound by 6 ms, and the modules of Nova that shape a sawtooth.
  const calls = devices.filter(item => !['press', 'pump'].includes(item.id)).flatMap(item => {
    const heard = item.sections ? { fm: 3, fmh: 2, penv: 12, pdecay: 0.1, lpenv: 3, lpdecay: 0.3, lprate: 2, lpdepth: 0.5 } : Object.values(item.presets)[0]
    const quiet = item.sections ? { fm: 0, penv: 0, lpenv: 0, lpdepth: 0 } : silence(item)
    // Release belongs to the envelope of the track.
    return Object.entries(heard).filter(([key]) => key !== 'release').map(([key, value]) => `.${key}("<${{ ...quiet }[key] ?? value} ${value}>")`)
  }).join('')
  const bar = '[c3 _ _ _ e3 _ _ _ g3 _ _ _ [c4,e4] _ _ _]'
  const files: string[] = []
  for (const effects of [calls, '']) {
    await importSource(page, 'Off', `// Off
setcpm(30)
note("<${bar} ${bar}>").s("sawtooth").attack(0.005).sustain(0.6).release(0.05)${effects}
`)
    files.push((await exportDuck(page, 'mix')).toString('base64'))
  }
  // The level of the difference in each bar, against the plain track.
  const [off, on] = await page.evaluate(async files => {
    const [a, b] = await Promise.all(files.map(async data =>
      (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer)).getChannelData(0)))
    const power = (from: number, value: (i: number) => number) => {
      let sum = 0
      for (let i = from; i < from + 95000; i++) sum += value(i) ** 2
      return sum
    }
    return [0, 96000].map(from => 10 * Math.log10(power(from, i => a[i] - b[i]) / power(from, i => b[i])))
  }, files)
  expect(off).toBeLessThan(-15)
  expect(on).toBeGreaterThan(-6)
  check()
})

test('tracks that ask one bus for different sizes still export, and the latest note decides', async ({ page }) => {
  const check = await open(page)
  const both = (first: number, second: number) => spacious(`.roomsize(${first}),
  // Other
  note("<[c4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]>").s("sine").decay(0.05).sustain(0).release(0.02).room(0.3).roomsize(${second})`)
  const levels: number[] = []
  for (const [first, second] of [[8, 0.3], [0.3, 8]]) {
    await importSource(page, 'Space', both(first, second))
    levels.push((await beats(page, await exportDuck(page, 'mix')))[0][1])
  }
  expect(levels[0]).toBeLessThan(1e-3)
  expect(levels[1]).toBeGreaterThan(1e-2)
  check()
})

test('a strip moves a track to another bus, sends to space and flags clashing echo times', async ({ page }) => {
  const check = await open(page)
  await page.locator('#mixer-toggle').click()
  const strip = (name: string) => page.locator('.strip').filter({ has: page.getByRole('button', { name: 'Select ' + name }) })
  const bus = page.getByLabel('Glass Keys bus')
  await expect(bus).toHaveValue('2')
  await expect(bus.locator('option[value="3"]')).toHaveText('Bus 3 · Cloud Pad')
  await expect(bus.locator('option[value="2"]')).toHaveText('Bus 2')
  await bus.selectOption('3')
  await expect(bus).toHaveValue('3')
  await expect(strip('Glass Keys').locator('.clash')).toHaveText('Echo times differ on bus 3')
  await expect(strip('Cloud Pad').locator('.clash')).toBeVisible()
  await expect(strip('Soft Pluck').locator('.clash')).toBeHidden()

  const space = strip('Pulse Drum').getByRole('slider', { name: 'Pulse Drum space' })
  await expect(space).toHaveAttribute('aria-valuetext', '0%')
  await space.focus()
  await page.keyboard.press('End')
  await expect(space).toHaveAttribute('aria-valuetext', '95%')
  await page.getByRole('button', { name: 'Devices' }).first().click()
  await page.getByRole('button', { name: 'Pulse Drum', exact: true }).click()
  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  await expect(page.locator('#expression')).toHaveText('.room(0.95)')

  // Devices, the piano roll and the mixer share the lower panel.
  await page.locator('#mixer-toggle').click()
  await page.locator('#undo').click()
  await page.locator('#undo').click()
  await expect(bus).toHaveValue('2')
  await expect(strip('Glass Keys').locator('.clash')).toBeHidden()
  check()
})

test('the master stays with the project, outside undo, and the export dialog says where it applies', async ({ page }) => {
  const check = await open(page)
  await page.locator('#mixer-toggle').click()
  const limiter = page.getByRole('button', { name: 'Master limiter' })
  const low = page.getByRole('slider', { name: 'Master low' })
  await limiter.click()
  await low.fill('3.5')
  await expect(limiter).toHaveAttribute('aria-pressed', 'true')
  await expect(low).toHaveAttribute('aria-valuetext', '+3.5 dB')
  await expect(page.locator('#undo')).toBeDisabled()
  await expect(page.locator('#save-state')).toHaveText('Saved locally')

  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  // The mixer was open, so it opens with the project.
  await expect(page.locator('#mixer')).toBeVisible()
  await expect(limiter).toHaveAttribute('aria-pressed', 'true')
  await expect(low).toHaveValue('3.5')

  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  const apply = dialog.getByRole('checkbox', { name: /Apply the master/ })
  const note = page.locator('#export-master-note')
  await expect(apply).toBeChecked()
  await expect(page.locator('#export-master-state')).toHaveText('Low +3.5 dB, limiter')
  await expect(note).toHaveText('The master from the mixer shapes the file. The .strudel source does not carry it.')
  await dialog.getByLabel('Tracks').selectOption('stems')
  await expect(apply).toBeDisabled()
  await expect(note).toHaveText('Stems skip the master.')
  await dialog.getByLabel('Tracks').selectOption('mix')
  await apply.uncheck()
  await expect(note).toHaveText('The file sounds exactly as Strudel plays the source.')
  await dialog.getByLabel('Format').selectOption('midi')
  await expect(apply).toBeHidden()
  check()
})

// Two quiet tracks without reverb, whose noise would differ between renders.
const quiet = `// Quiet
setcpm(30)
stack(
  // Lead
  note("<[c4 e4 g4 c5]>").s("sawtooth").gain(0.1).orbit(1),
  // Bass
  note("<[c2 ~ c2 ~]>").s("square").gain(0.1).orbit(2)
)
`
// Three loud chords that sum far above full scale.
const hot = `// Hot
setcpm(30)
stack(
  // One
  note("<[[c3,e3,g3] ~ [c3,e3,g3] ~]>").s("sawtooth").gain(1.5).orbit(1),
  // Two
  note("<[[c4,e4,g4] ~ [c4,e4,g4] ~]>").s("square").gain(1.5).orbit(2),
  // Three
  note("<[[c2,g2] ~ [c2,g2] ~]>").s("sawtooth").gain(1.5).orbit(3)
)
`

async function render(page: Page, master: boolean) {
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await dialog.getByLabel('Format').selectOption('wav')
  await dialog.getByLabel('Quality').selectOption('32')
  await dialog.getByLabel('Tracks').selectOption('mix')
  await dialog.getByLabel('Tail (seconds)').fill('0')
  await dialog.getByLabel('Normalize').uncheck()
  await dialog.getByRole('checkbox', { name: /Apply the master/ }).setChecked(master)
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  const bytes = readFileSync(await (await saved).path())
  await expect(dialog.getByRole('status')).toHaveText(/^Exported/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  return bytes
}

function measure(page: Page, bytes: Buffer) {
  return page.evaluate(async data => {
    const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer)
    let peak = 0
    let sum = 0
    for (let channel = 0; channel < 2; channel++) {
      const samples = buffer.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) {
        peak = Math.max(peak, Math.abs(samples[i]))
        if (channel === 0) sum += samples[i] ** 2
      }
    }
    return { peak, rms: Math.sqrt(sum / buffer.length) }
  }, bytes.toString('base64'))
}

/** The shift in frames that best lines b up with a. */
function lag(page: Page, a: Buffer, b: Buffer) {
  return page.evaluate(async ([a, b]) => {
    const decode = async (data: string) => (await new OfflineAudioContext(2, 1, 48000)
      .decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer)).getChannelData(0)
    const [x, y] = [await decode(a), await decode(b)]
    let best = -Infinity
    let shift = 0
    for (let offset = -400; offset <= 400; offset++) {
      let sum = 0
      for (let i = 2000; i < 40000; i++) sum += x[i] * y[i + offset]
      if (sum > best) [best, shift] = [sum, offset]
    }
    return shift
  }, [a.toString('base64'), b.toString('base64')])
}

test('a flat master changes no sample, and the limiter keeps quiet levels and holds loud peaks', async ({ page }) => {
  const check = await open(page)
  await importSource(page, 'Quiet', quiet)
  const plain = await render(page, false)
  expect((await render(page, true)).equals(plain)).toBe(true)

  await page.locator('#mixer-toggle').click()
  await page.getByRole('button', { name: 'Master limiter' }).click()
  const mastered = await render(page, true)
  const before = await measure(page, plain)
  const limited = await measure(page, mastered)
  expect(limited.rms / before.rms).toBeGreaterThan(0.97)
  expect(limited.rms / before.rms).toBeLessThan(1.03)
  // The limiter looks ahead. Its delay is trimmed, so the mix lines up with stems.
  expect(await lag(page, plain, mastered)).toBe(0)

  await importSource(page, 'Hot', hot)
  if (await page.getByRole('button', { name: 'Master limiter' }).getAttribute('aria-pressed') !== 'true') {
    await page.getByRole('button', { name: 'Master limiter' }).click()
  }
  expect((await measure(page, await render(page, false))).peak).toBeGreaterThan(1.5)
  expect((await measure(page, await render(page, true))).peak).toBeLessThanOrEqual(10 ** (-0.3 / 20) + 1e-6)
  check()
})
