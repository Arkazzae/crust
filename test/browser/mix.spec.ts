import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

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
  check()
})

// A pad holds each bar on orbit 1. A loud kick on every beat lowers orbit 1 with Pump.
const ducked = `// Duck
setcpm(30)
stack(
  // Pad
  note("<[c3 _ _ _ _ _ _ _ _ _ _ _ _ _ _ _]>").s("sawtooth").attack(0.001).sustain(1).release(0.01).gain(0.5).orbit(1),
  // Kick
  note("<[c2 ~ ~ ~ c2 ~ ~ ~ c2 ~ ~ ~ c2 ~ ~ ~]>").s("sbd").gain(1).orbit(2)
    .duckorbit(1).duckdepth(1).duckonset(0.005).duckattack(0.3)
)
`

test('a selected-track export keeps the dips from Pump on another track, without its sound', async ({ page }) => {
  const check = await open(page)
  await importSource(page, 'Duck', ducked)
  await page.getByRole('button', { name: 'Pad', exact: true }).click()
  await page.locator('#settings summary').click()
  await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export audio or MIDI' })
  await dialog.getByLabel('Format').selectOption('wav')
  await dialog.getByLabel('Tracks').selectOption('track')
  await dialog.getByLabel('Tail (seconds)').fill('0')
  await dialog.getByLabel('Normalize').uncheck()
  const saved = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  const bytes = readFileSync(await (await saved).path())
  await expect(dialog.getByRole('status')).toHaveText(/^Exported/)
  // Level just after each beat and just before the next one. A beat lasts half a second at setcpm(30).
  const levels = await page.evaluate(async data => {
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
  for (const [dip, swell] of levels) {
    expect(dip).toBeLessThan(0.01)
    expect(swell).toBeGreaterThan(0.05)
  }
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
