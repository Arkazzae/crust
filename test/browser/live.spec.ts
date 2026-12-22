import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

type Fake = {
  requested: unknown[]
  midi(bytes: number[], id?: string): void
  plug(id: string, name?: string): void
  unplug(id: string): void
}

// MIDI inputs the page can see, by default one keyboard, and a way to play, plug and unplug them from the test.
function fakeMidi(page: Page, names = ['Test Keys']) {
  return page.addInitScript(list => {
    type Port = { id: string, name: string, state: string, onmidimessage: null | ((event: unknown) => void), close(): Promise<void> }
    const port = (id: string, name: string): Port => ({ id, name, state: 'connected', onmidimessage: null, close: async () => {} })
    const inputs = new Map(list.map((name, i) => [String(i + 1), port(String(i + 1), name)]))
    const access = { inputs, outputs: new Map(), onstatechange: null as null | (() => void), sysexEnabled: false }
    const target = window as unknown as Fake
    target.requested = []
    target.midi = (bytes, id = '1') => inputs.get(id)?.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: performance.now() })
    target.plug = (id, name) => {
      const known = inputs.get(id)
      if (known) known.state = 'connected'
      else inputs.set(id, port(id, name ?? 'MIDI input'))
      access.onstatechange?.()
    }
    target.unplug = id => {
      const known = inputs.get(id)
      if (known) known.state = 'disconnected'
      access.onstatechange?.()
    }
    Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', {
      configurable: true,
      value: async (options: unknown) => {
        target.requested.push(options)
        return access
      },
    })
  }, names)
}

/** Allow MIDI before the page asks. Only Chromium's test driver knows the permission, so elsewhere the page is told so. */
async function allowMidi(page: Page, browserName: string) {
  if (browserName === 'chromium') return page.context().grantPermissions(['midi'])
  await page.addInitScript(() => {
    const { query } = Permissions.prototype
    Permissions.prototype.query = function (descriptor) {
      return descriptor.name as string === 'midi' ? Promise.resolve({ state: 'granted' } as PermissionStatus) : query.call(this, descriptor)
    }
  })
}

const midi = (page: Page, bytes: number[], id = '1') =>
  page.evaluate(([data, port]) => (window as unknown as Fake).midi(data, port), [bytes, id] as const)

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

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

const level = (page: Page) => page.locator('.meter i').first().evaluate(element =>
  new DOMMatrix(getComputedStyle(element).transform).a)

async function connect(page: Page) {
  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await dialog.getByRole('button', { name: 'Connect MIDI devices' }).click()
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Test Keys' })).toBeVisible()
  await expect(dialog).toContainText('Notes play Glass Keys, the selected track')
  await dialog.getByRole('button', { name: 'Close' }).click()
}

test('a MIDI keyboard plays the selected track live, with its release, and writes nothing', async ({ page }) => {
  await fakeMidi(page)
  await page.addInitScript(() => {
    const Native = window.AudioContext
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options)
        Object.assign(window, { context: this })
      }
    }
  })
  const check = await open(page)
  await connect(page)
  expect(await page.evaluate(() => (window as unknown as { requested: unknown[] }).requested)).toEqual([{ sysex: false }])
  await expect(page.getByRole('button', { name: 'Play live' })).toHaveClass(/armed/)
  await expect(page.getByRole('button', { name: 'Play live' })).toHaveAttribute('title', 'Play live: MIDI from Test Keys')

  // The clock below is about a note that audio is ready for. A slow machine needs a moment to get there.
  await page.waitForFunction(() => ((window as unknown as { context?: AudioContext }).context?.currentTime ?? 0) > 0.1)
  // Audio that has just started can run ahead in larger steps. SuperDough then drops a note whose start the clock has
  // passed once its sound is ready, and the note starts again. This comes first, before any echo could move the meters.
  const dropped: string[] = []
  page.on('console', message => {
    if (/skip hap|in the past/.test(message.text())) dropped.push(message.text())
  })
  await page.evaluate(() => {
    const clock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!.get!
    let reads = 0
    let ahead = true
    setTimeout(() => { ahead = false })
    // The note reads the clock, and SuperDough reads it before and after it builds the sound.
    Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
      configurable: true,
      get(this: BaseAudioContext) {
        const now = clock.call(this) as number
        return ahead && reads++ >= 2 ? now + 0.05 : now
      },
    })
    ;(window as unknown as Fake).midi([0x90, 62, 100])
  })
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  expect(dropped).toEqual([expect.stringContaining('skip hap: still loading')])
  await midi(page, [0x80, 62, 0])
  await expect.poll(() => level(page)).toBe(0)

  // The transport is stopped, so only the live note moves the meters.
  await midi(page, [0x90, 60, 110])
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  // Held past a second, a note of a synth keeps sounding.
  await page.waitForTimeout(1200)
  expect(await level(page)).toBeGreaterThan(0.2)
  await midi(page, [0x80, 60, 0])
  await expect.poll(() => level(page)).toBe(0)

  // The sustain pedal holds a note until it comes up, and All notes off ends everything.
  await midi(page, [0xb0, 64, 127])
  await midi(page, [0x90, 64, 100])
  await midi(page, [0x80, 64, 0])
  await page.waitForTimeout(700)
  expect(await level(page)).toBeGreaterThan(0.2)
  await midi(page, [0xb0, 64, 0])
  await expect.poll(() => level(page)).toBe(0)
  await midi(page, [0x90, 67, 100])
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await midi(page, [0xb0, 123, 0])
  await expect.poll(() => level(page)).toBe(0)

  // An export takes the audio context. A note held through it ends, and the keyboard plays again afterwards.
  await midi(page, [0x90, 72, 100])
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const exporting = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  const saved = page.waitForEvent('download')
  await exporting.getByRole('button', { name: 'Export', exact: true }).click()
  await saved
  await expect(exporting.getByRole('status')).toHaveText(/^Exported/)
  await exporting.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => level(page)).toBe(0)
  await midi(page, [0x80, 72, 0])
  await midi(page, [0x90, 60, 100])
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await midi(page, [0x80, 60, 0])
  await expect.poll(() => level(page)).toBe(0)


  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('MIDI learn links a knob to a dial, one revision per turn, and the project keeps the link', async ({ page, browserName }) => {
  await allowMidi(page, browserName)
  await fakeMidi(page)
  const check = await open(page)
  await connect(page)
  const cutoff = page.getByRole('slider', { name: 'Prism Cutoff' })
  const link = page.getByRole('menu').getByRole('menuitem', { name: 'Link to MIDI control…' })
  await cutoff.click({ button: 'right' })
  await link.click()
  const hint = page.locator('#live-hint')
  await expect(hint).toContainText('Move a knob or fader on your MIDI device to link it to Glass Keys, Prism Cutoff.')
  // Escape stops listening, and the menu from the keyboard starts again.
  await page.keyboard.press('Escape')
  await expect(hint).toBeHidden()
  await cutoff.focus()
  await page.keyboard.press('Shift+F10')
  await link.click()
  await expect(hint).toContainText('link it to Glass Keys, Prism Cutoff')
  // Notes, the pedal and bank select never become links.
  await midi(page, [0xb0, 64, 127])
  await midi(page, [0xb0, 0, 1])
  await expect(hint).toContainText('link it to')
  await midi(page, [0xb0, 64, 0])
  await midi(page, [0xb0, 74, 30])
  await expect(hint).toContainText('Linked controller 74 on channel 1 to Glass Keys, Prism Cutoff.')
  await expect(cutoff).toHaveAttribute('aria-valuenow', '3400')

  // A sweep previews every step and writes one revision when the knob rests.
  for (const value of [40, 80, 110, 127]) await midi(page, [0xb0, 74, value])
  await expect(cutoff).toHaveAttribute('aria-valuenow', '16000')
  await expect(page.locator('#undo')).toBeEnabled()
  expect(await download(page)).toBe(demo.replace('.lpf(3400)', '.lpf(16000)'))
  await page.locator('#undo').click()
  await expect(cutoff).toHaveAttribute('aria-valuenow', '3400')
  await expect(page.locator('#undo')).toBeDisabled()

  // Another channel or controller moves nothing.
  await midi(page, [0xb1, 74, 0])
  await midi(page, [0xb0, 75, 0])
  await page.waitForTimeout(500)
  await expect(cutoff).toHaveAttribute('aria-valuenow', '3400')

  // A mixer strip's menu links each of its faders, and linking moves nothing.
  await page.getByRole('button', { name: 'Mixer', exact: true }).click()
  await page.locator('#strips .strip').nth(2).click({ button: 'right', position: { x: 4, y: 4 } })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Link volume to MIDI control…' }).click()
  await expect(hint).toContainText('link it to Glass Keys')
  await midi(page, [0xb0, 7, 20])
  await expect(hint).toContainText(/Linked controller 7 on channel 1 to Glass Keys/)
  await expect(page.locator('#undo')).toBeDisabled()
  await page.getByRole('button', { name: 'Devices', exact: true }).click()
  // A track's menu links its volume, as the right-click on its fader opens the track's menu.
  await page.locator('#arrangement .track').nth(2).locator('input[type=range]').click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveAccessibleName('Glass Keys')
  await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Link volume to MIDI control…' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()

  // Behind Code, the knob and program changes leave the project alone and say why.
  await page.locator('#code-tab').click()
  await midi(page, [0xb0, 74, 127])
  await midi(page, [0xc0, 3])
  await expect(page.locator('#live-hint-text')).toHaveText('Linked controls and program changes rest while Code or a dialog is open.')
  await page.waitForTimeout(500)
  await page.locator('#studio-tab').click()
  await expect(cutoff).toHaveAttribute('aria-valuenow', '3400')
  await expect(page.locator('#undo')).toBeDisabled()

  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await expect(dialog.locator('#midi-links li')).toHaveText([
    'Controller 74, channel 1: Glass Keys, Prism CutoffForget',
    'Controller 7, channel 1: Glass Keys, VolumeForget',
  ])
  await dialog.getByRole('button', { name: 'Close' }).click()

  // The link stays with the project, and MIDI connects again without asking.
  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Play live' })).toHaveAttribute('title', 'Play live: MIDI from Test Keys')
  expect(await page.evaluate(() => (window as unknown as { requested: unknown[] }).requested)).toEqual([{ sysex: false }])
  await page.getByRole('button', { name: 'Play live' }).click()
  await expect(dialog.locator('#midi-links li')).toHaveCount(2)
  await dialog.getByRole('button', { name: /^Forget the link to Glass Keys, Prism Cutoff$/ }).click()
  await dialog.getByRole('button', { name: /^Forget the link to Glass Keys, Volume$/ }).click()
  await expect(dialog.locator('#midi-links li')).toHaveCount(0)
  await expect(dialog.locator('#links-empty')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await check()
})

test('the Live dialog plays from one chosen input, and finds it again when it comes back', async ({ page, browserName }) => {
  await allowMidi(page, browserName)
  await fakeMidi(page, ['Test Keys', 'Pads'])
  const check = await open(page)
  await connect(page)
  const live = page.getByRole('button', { name: 'Play live' })
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  const choice = dialog.getByRole('combobox', { name: 'Play from' })
  await expect(live).toHaveAttribute('title', 'Play live: MIDI from Test Keys, Pads')
  await live.click()
  await expect(dialog.locator('#midi-inputs li')).toHaveText(['Test Keys', 'Pads'])
  await expect(choice).toHaveValue('')
  await choice.selectOption({ label: 'Pads' })
  await expect(dialog.locator('#midi-inputs li')).toHaveText(['Pads'])
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(live).toHaveAttribute('title', 'Play live: MIDI from Pads')

  // The other input plays nothing, and its knobs and program changes do nothing either.
  await midi(page, [0x90, 60, 100], '1')
  await midi(page, [0xc0, 2], '1')
  await page.waitForTimeout(400)
  expect(await level(page)).toBe(0)
  await midi(page, [0x90, 60, 100], '2')
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await midi(page, [0x80, 60, 0], '2')
  await expect.poll(() => level(page)).toBe(0)
  await expect(page.locator('#undo')).toBeDisabled()

  // Unplugged, the chosen input is missed rather than replaced by the other one.
  await page.evaluate(() => (window as unknown as Fake).unplug('2'))
  await live.click()
  await expect(dialog.locator('#midi-state')).toHaveText('Pads is not connected. Plug it in, or choose another input.')
  await expect(choice.locator('option:checked')).toHaveText('Pads (not connected)')
  await expect(live).not.toHaveClass(/armed/)
  // Back on another port, it comes with another id and is found by its name.
  await page.evaluate(() => (window as unknown as Fake).plug('3', 'Pads'))
  await expect(dialog.locator('#midi-inputs li')).toHaveText(['Pads'])
  await expect(choice.locator('option:checked')).toHaveText('Pads')
  await dialog.getByRole('button', { name: 'Close' }).click()

  // The choice belongs to this browser and survives a reload. Every input plays again once chosen.
  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await expect(live).toHaveAttribute('title', 'Play live: MIDI from Pads')
  await live.click()
  await choice.selectOption({ label: 'Every input' })
  await expect(dialog.locator('#midi-inputs li')).toHaveText(['Test Keys', 'Pads'])
  await dialog.getByRole('button', { name: 'Close' }).click()
  await check()
})

test('a program change picks a preset of the device on show, and can be switched off', async ({ page }) => {
  await fakeMidi(page)
  const check = await open(page)
  await connect(page)
  const preset = page.getByRole('combobox', { name: 'Prism preset' })
  const names = await preset.locator('option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value).filter(value => value !== 'Custom'))
  // The demo's keys start on the first preset.
  await expect(preset).toHaveValue(names[0])
  await midi(page, [0xc0, 2])
  await expect(preset).toHaveValue(names[2])
  await expect(page.locator('#live-hint-text')).toHaveText(`Prism preset ${names[2]}`)
  await midi(page, [0xc0, 1])
  await expect(preset).toHaveValue(names[1])
  // Browsing presets is one undo step, as with the arrows.
  await page.locator('#undo').click()
  await expect(preset).toHaveValue(names[0])
  await expect(page.locator('#undo')).toBeDisabled()
  await midi(page, [0xc0, 120])
  await expect(page.locator('#live-hint')).toContainText(`program 121 chooses none`)

  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await dialog.getByRole('checkbox', { name: /program change/ }).uncheck()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await midi(page, [0xc0, 2])
  await page.waitForTimeout(300)
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('shortcuts and the computer keys work the moment a dialog closes', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Play live' }).click()
  const live = page.getByRole('dialog', { name: 'Play live' })
  await live.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await live.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Aura', exact: true }).click()
  await page.getByRole('slider', { name: 'Aura Echo' }).press('ArrowUp')
  await page.getByRole('button', { name: 'Save Aura preset' }).click()
  await expect(page.getByLabel('Preset name')).toBeFocused()
  // The hidden field keeps focus until the page draws again, which a busy computer puts off.
  const taken = await page.evaluate(() => {
    const field = document.activeElement!
    field.closest('dialog')!.close()
    const send = (type: string, key: string, code: string) =>
      !field.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }))
    const note = send('keydown', 'a', 'KeyA')
    send('keyup', 'a', 'KeyA')
    return { note, slash: send('keydown', '/', 'Slash') }
  })
  expect(taken).toEqual({ note: true, slash: true })
  await expect(page.getByRole('searchbox', { name: 'Search the Browser' })).toBeFocused()
  await check()
})

test('the computer keys play notes, change octave and velocity, and stay out of text fields', async ({ page }) => {
  const check = await open(page)
  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await dialog.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await expect(dialog.locator('#keys-state')).toHaveText('A plays c4 at velocity 90.')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'Play live' })).toHaveAttribute('title', 'Play live: computer keys on')

  await page.keyboard.down('a')
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await page.keyboard.up('a')
  await expect.poll(() => level(page)).toBe(0)
  await page.keyboard.press('x')
  await expect(page.locator('#live-hint-text')).toHaveText('A plays c5 at velocity 90.')
  await page.keyboard.press('c')
  await expect(page.locator('#live-hint-text')).toHaveText('A plays c5 at velocity 64.')

  // A letter typed into a field is only text, and shortcuts with a modifier keep their meaning.
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  await page.getByRole('searchbox').fill('as')
  await expect(page.getByRole('searchbox')).toHaveValue('as')
  await page.waitForTimeout(300)
  expect(await level(page)).toBe(0)
  await expect(page.locator('#undo')).toBeDisabled()
  expect(await download(page)).toBe(demo)
  await check()
})

test('a held note starts even when the clock runs past it three times in a row', async ({ page }) => {
  await fakeMidi(page)
  const check = await open(page)
  await connect(page)
  await page.evaluate(() => {
    // The first three times the note's sound is built, the clock moves on by 150 ms before SuperDough reads it again,
    // as on a machine that is still busy starting audio.
    const clock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!.get!
    const starts = new Set<number>()
    Object.assign(window, { starts })
    Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
      configurable: true,
      get(this: BaseAudioContext) { return clock.call(this) as number + Math.min(starts.size, 3) * 0.15 },
    })
    const { start } = AudioScheduledSourceNode.prototype
    AudioScheduledSourceNode.prototype.start = function (when = 0) {
      starts.add(when)
      return start.call(this, when)
    }
    ;(window as unknown as Fake).midi([0x90, 62, 100])
  })
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  expect(await page.evaluate(() => (window as unknown as { starts: Set<number> }).starts.size)).toBeGreaterThan(3)
  await midi(page, [0x80, 62, 0])
  await expect.poll(() => level(page)).toBe(0)
  await check()
})

test('the first note waits for audio that is slow to start, and a key let go before that stays silent', async ({ page }) => {
  await page.addInitScript(() => {
    const { resume } = AudioContext.prototype
    AudioContext.prototype.resume = async function () {
      await new Promise(resolve => setTimeout(resolve, 1500))
      return resume.call(this)
    }
    // Chromium starts a context made after a gesture on its own. Slow machines take their time with that too.
    Object.defineProperty(AudioContext.prototype, 'state', {
      configurable: true,
      get(this: AudioContext) {
        const made = (this as unknown as { made?: number }).made ??= performance.now()
        const state = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state')!.get!.call(this) as AudioContextState
        return state === 'running' && performance.now() - made < 1500 ? 'suspended' : state
      },
    })
  })
  const check = await open(page)
  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await dialog.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.keyboard.press('s')
  await page.keyboard.down('a')
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await expect(page.locator('#live-hint-text')).not.toContainText('Click anywhere')
  await page.keyboard.up('a')
  // Nothing is left sounding, so the key let go early never started.
  await expect.poll(() => level(page)).toBe(0)
  await check()
})

test('a browser without Web MIDI says so and still plays from the computer keys', async ({ page }) => {
  await page.addInitScript(() => {
    delete (Navigator.prototype as { requestMIDIAccess?: unknown }).requestMIDIAccess
  })
  const check = await open(page)
  // A dial's menu offers no link, since nothing could be linked.
  await page.getByRole('slider', { name: 'Prism Cutoff' }).click({ button: 'right' })
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /^Reset/ })).toBeVisible()
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /MIDI/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(page.locator('#live-hint')).toBeHidden()
  await page.getByRole('button', { name: 'Play live' }).click()
  const dialog = page.getByRole('dialog', { name: 'Play live' })
  await expect(dialog.locator('#midi-state')).toContainText('This browser has no Web MIDI')
  await expect(dialog.locator('#midi-state')).toContainText('Safari')
  await expect(dialog.getByRole('button', { name: 'Connect MIDI devices' })).toBeHidden()
  await expect(dialog.getByRole('checkbox', { name: /program change/ })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: 'Play notes from the computer keys' }).check()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.keyboard.down('k')
  await expect.poll(() => level(page)).toBeGreaterThan(0.2)
  await page.keyboard.up('k')
  await check()
})
