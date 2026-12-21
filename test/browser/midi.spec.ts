import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { encodeMidi } from '../../src/export/midi.ts'

async function pick(page: Page, name: string, bytes: Uint8Array) {
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#settings summary').click()
  await page.locator('#import-midi').click()
  await (await chooser).setFiles({ name, mimeType: 'audio/midi', buffer: Buffer.from(bytes) })
}

test('a MIDI file opens as a new project after Crust shows what the grid changes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  const song = encodeMidi('Song', 120, [
    { name: 'Bass', channel: 0, notes: [{ start: 0, duration: 2, pitch: 36, velocity: 100 }, { start: 2, duration: 1, pitch: 43, velocity: 60 }] },
    { name: 'Chords', channel: 1, notes: [60, 64, 67, 71, 74].map(pitch => ({ start: 4, duration: 4, pitch, velocity: 90 })) },
  ])

  // Cancel leaves the current project as it was.
  await pick(page, 'Song.mid', song)
  const dialog = page.getByRole('dialog', { name: 'Import Song' })
  await expect(dialog).toBeVisible()
  await expect(page.locator('#midi-summary')).toHaveText('120 BPM · 2 bars · 2 tracks · 6 of 7 notes play exactly as written')
  await expect(dialog.getByRole('row')).toHaveText([
    'TrackInstrumentNotesGrid', 'BassSub Bass216 steps', 'ChordsGlass Keys516 steps',
  ])
  await expect(dialog.getByRole('listitem')).toHaveText(['1 chord tone left out. A step holds up to 4 notes.'])
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('#title')).toHaveText('Glass Prelude')

  await pick(page, 'Song.mid', song)
  await dialog.getByRole('button', { name: 'Open as new project' }).click()
  await expect(page.locator('#title')).toHaveText('Song')
  await expect(page.locator('.track')).toHaveCount(2)
  await expect(page.getByRole('combobox', { name: 'Project length' })).toHaveValue('2')
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  const text = readFileSync(await (await pending).path(), 'utf8')
  expect(text).toContain('setcpm(30)')
  expect(text).toContain(`note("<[c2 _ _ _ _ _ _ _ g2 _ _ _ ~ ~ ~ ~] [${Array(16).fill('~').join(' ')}]>")`
    + `.velocity("<[1 ~ ~ ~ ~ ~ ~ ~ 0.6 ~ ~ ~ ~ ~ ~ ~] [${Array(16).fill('~').join(' ')}]>").s("sine")`)
  expect(text).toContain(`[[e4,g4,b4,d5] ${Array(15).fill('_').join(' ')}]`)

  // The project it replaced stays in the library.
  await page.locator('#settings summary').click()
  await page.locator('#open').click()
  await expect(page.getByRole('button', { name: 'Open Glass Prelude' })).toBeEnabled()
  await page.keyboard.press('Escape')

  // A file Crust cannot read leaves the project alone, and its bytes are not offered as a .strudel file.
  await pick(page, 'Broken.mid', new TextEncoder().encode('MThd'))
  await expect(page.locator('#problem-message')).toHaveText('Choose a Standard MIDI File (.mid). Your applied project is unchanged.')
  await expect(page.locator('#export-file')).toBeHidden()
  await expect(page.locator('#edit-file')).toBeHidden()
  await page.locator('#problem').getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('#title')).toHaveText('Song')
  expect(errors).toEqual([])
})
