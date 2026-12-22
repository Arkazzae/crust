import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { encodeMidi } from '../../src/export/midi.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const song = encodeMidi('Song', 120, [
  { name: 'Bass', channel: 0, notes: [{ start: 0, duration: 2, pitch: 36, velocity: 100 }, { start: 2, duration: 1, pitch: 43, velocity: 60 }] },
  { name: 'Chords', channel: 1, notes: [60, 64, 67].map(pitch => ({ start: 4, duration: 4, pitch, velocity: 90 })) },
])

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => expect(errors).toEqual([])
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

type Item = { name: string, type: string, bytes: number[] }
// Drag files over an element as the browser does: enter, hover, then drop. Returns the hint shown while hovering.
async function drag(page: Page, target: Locator, items: Item[], drop = true) {
  const data = await page.evaluateHandle(list => {
    const transfer = new DataTransfer()
    for (const item of list) transfer.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: item.type }))
    return transfer
  }, items)
  await target.dispatchEvent('dragenter', { dataTransfer: data })
  await target.dispatchEvent('dragover', { dataTransfer: data })
  const hint = await page.locator('#drop-hint').isVisible() ? await page.locator('#drop-hint').textContent() : ''
  if (drop) await target.dispatchEvent('drop', { dataTransfer: data })
  return hint
}
const midiFile = (name = 'Song.mid'): Item => ({ name, type: 'audio/midi', bytes: [...song] })

test('a MIDI file dropped anywhere opens, on the Arranger joins and on a track replaces its notes', async ({ page }) => {
  const check = await open(page)
  const dialog = page.locator('#midi-dialog')

  // Anywhere else, the file opens as a new project after the usual summary.
  expect(await drag(page, page.locator('#devices'), [midiFile()])).toBe('Drop a .strudel or MIDI file to open it as a new project')
  await expect(page.getByRole('dialog', { name: 'Import Song' })).toBeVisible()
  await expect(page.locator('#confirm-midi')).toHaveText('Open as new project')
  await page.locator('#cancel-midi').click()
  await expect(page.locator('#drop-hint')).toBeHidden()

  // The Arranger adds the parts as tracks of this project, at its tempo, in one undo step.
  const arranger = page.locator('#arrangement .caption')
  expect(await drag(page, arranger, [midiFile()], false)).toBe('Drop a MIDI file to add its parts as new tracks')
  await expect(page.locator('#arrangement')).toHaveClass(/drop-target/)
  await arranger.dispatchEvent('drop', { dataTransfer: await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'Song.mid', { type: 'audio/midi' }))
    return transfer
  }, [...song]) })
  await expect(page.getByRole('dialog', { name: 'Add Song' })).toBeVisible()
  await expect(page.locator('#midi-summary')).toHaveText('104 BPM · 8 bars · 2 new tracks · 5 of 5 notes play exactly as written')
  await expect(dialog.getByRole('listitem')).toHaveText(["Plays at the project's 104 BPM. The file asks for 120 BPM."])
  await expect(page.locator('#arrangement')).not.toHaveClass(/drop-target/)
  await page.locator('#confirm-midi').click()
  await expect(page.locator('.track')).toHaveCount(7)
  await expect(page.locator('.track-name').nth(5)).toContainText('Bass')
  await expect(page.locator('.track-name').nth(6)).toContainText('Chords')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.track')).toHaveCount(5)
  expect(await download(page)).toBe(demo)

  // A track row replaces that track's notes and keeps its sound. The file's other part can be chosen.
  const lane = page.locator('.lane').nth(1)
  const name = await page.locator('.track-name').nth(1).innerText()
  const track = name.replace(/^\d+\s*/, '')
  expect(await drag(page, lane, [midiFile()], false)).toBe(`Drop a MIDI file to replace the notes of ${track}`)
  await expect(page.locator('.track').nth(1)).toHaveClass(/drop-target/)
  await lane.dispatchEvent('drop', { dataTransfer: await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'Song.mid', { type: 'audio/midi' }))
    return transfer
  }, [...song]) })
  await expect(page.getByRole('dialog', { name: `Replace the notes of ${track}` })).toBeVisible()
  await expect(page.locator('#midi-part-field')).toBeVisible()
  await expect(page.locator('#midi-part')).toHaveValue('1')
  await page.locator('#midi-part').selectOption('0')
  await expect(dialog.getByRole('row').nth(1)).toContainText('2')
  await page.locator('#confirm-midi').click()
  await expect(dialog).toBeHidden()
  const replaced = await download(page)
  expect(replaced).toContain('note("<[c2 _ _ _ _ _ _ _ g2 _ _ _ ~ ~ ~ ~]')
  expect(replaced.split('\n').filter((line, i) => line !== demo.split('\n')[i]).length).toBeLessThanOrEqual(2)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await download(page)).toBe(demo)
  check()
})

test('dropped .strudel files open, and other files, several files or a Code draft are refused', async ({ page }) => {
  const check = await open(page)
  const text = demo.replace('// Glass Prelude', '// Dropped')
  await drag(page, page.locator('#browser-toggle'), [{ name: 'Dropped.strudel', type: '', bytes: [...new TextEncoder().encode(text)] }])
  await expect(page.locator('#title')).toHaveText('Dropped')

  await drag(page, page.locator('#arrangement'), [{ name: 'Cover.png', type: 'image/png', bytes: [1, 2, 3] }])
  await expect(page.locator('#problem-message')).toHaveText('Crust opens .strudel, MIDI and audio files. Drop one of those. Your applied project is unchanged.')
  await page.locator('#problem').getByRole('button', { name: 'Close' }).click()

  await drag(page, page.locator('#arrangement'), [midiFile('A.mid'), midiFile('B.mid')])
  await expect(page.locator('#problem-message')).toHaveText('Drop one file at a time. Your applied project is unchanged.')
  await page.locator('#problem').getByRole('button', { name: 'Close' }).click()

  // An open dialog takes no drop, and the page never navigates to the file.
  await page.locator('#settings summary').click()
  await page.locator('#rename').click()
  await expect(page.locator('#rename-dialog')).toBeVisible()
  expect(await drag(page, page.locator('#rename-dialog'), [midiFile()])).toBe('')
  await expect(page.locator('#midi-dialog')).toBeHidden()
  await page.locator('#cancel-rename').click()

  // A Code draft must be applied or reverted before a file changes this project.
  await page.locator('#code-tab').click()
  await expect(page.locator('#editor .monaco-editor')).toBeVisible()
  // Code opens with the selected track's cutoff selected, so typing changes the draft.
  await page.keyboard.insertText('1200')
  await expect(page.locator('#revert')).toBeEnabled()
  await drag(page, page.locator('#arrangement'), [midiFile()])
  await expect(page.locator('#problem-message')).toHaveText('Apply or revert the Code draft first. Your applied project is unchanged.')
  await page.locator('#problem').getByRole('button', { name: 'Close' }).click()
  await page.locator('#revert').click()
  await expect(page.locator('#revert')).toBeDisabled()
  check()
  expect(page.url()).toMatch(/\/$/)
})

test('the gear menu adds MIDI tracks and the Inspector replaces a track’s notes without dragging', async ({ page }) => {
  const check = await open(page)
  const file = { name: 'Song.mid', mimeType: 'audio/midi', buffer: Buffer.from(song) }

  await page.locator('#settings summary').focus()
  await page.keyboard.press('Enter')
  let chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add MIDI or a sample…' }).press('Enter')
  await (await chooser).setFiles(file)
  await expect(page.getByRole('dialog', { name: 'Add Song' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.track')).toHaveCount(7)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.track')).toHaveCount(5)

  // The selected track is Glass Keys. Its notes come from the file's busier part unless another is chosen.
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const replace = page.getByRole('button', { name: 'Replace notes from MIDI…' })
  await expect(replace).toBeEnabled()
  chooser = page.waitForEvent('filechooser')
  await replace.press('Enter')
  await (await chooser).setFiles(file)
  await expect(page.getByRole('dialog', { name: 'Replace the notes of Glass Keys' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('#midi-dialog')).toBeHidden()
  const replaced = await download(page)
  expect(replaced).not.toBe(demo)
  expect(replaced).toContain('.s("triangle")')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await download(page)).toBe(demo)
  check()
})
