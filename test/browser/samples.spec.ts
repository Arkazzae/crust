import { readFileSync } from 'node:fs'
import { test, expect, type JSHandle, type Locator, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // Own samples never leave the browser: every request stays on the site's origin or in memory.
  const outside: string[] = []
  const own = new URL(test.info().project.use.baseURL!).origin
  page.on('request', request => {
    const url = request.url()
    if (!url.startsWith(own) && !/^(blob|data):/.test(url)) outside.push(url)
  })
  await page.goto('./')
  await expect(page.locator('#play')).toBeEnabled()
  return () => {
    expect(errors).toEqual([])
    expect(outside).toEqual([])
  }
}

async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  return readFileSync(await (await pending).path(), 'utf8')
}

type Tone = { name: string, seconds?: number, rate?: number, hz?: number, raw?: number[] }
// A WAV file made in the page: a fading sine, or raw bytes.
function audioFile(page: Page, tone: Tone) {
  return page.evaluateHandle(({ name, seconds = 1, rate = 44100, hz = 440, raw }) => {
    let bytes: Uint8Array<ArrayBuffer>
    if (raw) bytes = new Uint8Array(raw)
    else {
      const frames = Math.round(seconds * rate)
      const view = new DataView(new ArrayBuffer(44 + frames * 2))
      const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
      text(0, 'RIFF'); view.setUint32(4, 36 + frames * 2, true); text(8, 'WAVE'); text(12, 'fmt ')
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true)
      view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 2, true)
      for (let i = 0; i < frames; i++) {
        view.setInt16(44 + i * 2, Math.round(16000 * Math.sin(2 * Math.PI * hz * i / rate) * (1 - i / frames)), true)
      }
      bytes = new Uint8Array(view.buffer)
    }
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], name, { type: name.endsWith('.wav') ? 'audio/wav' : '' }))
    return transfer
  }, tone)
}

async function drag(page: Page, target: Locator, data: JSHandle<DataTransfer>) {
  await target.dispatchEvent('dragenter', { dataTransfer: data })
  await target.dispatchEvent('dragover', { dataTransfer: data })
  const hint = await page.locator('#drop-hint').textContent()
  await target.dispatchEvent('drop', { dataTransfer: data })
  return hint
}

const dialog = (page: Page) => page.locator('#sample-dialog')
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })

async function addVox(page: Page) {
  expect(await drag(page, page.locator('#arrangement .caption'), await audioFile(page, { name: 'Vox Hit.wav' })))
    .toBe('Drop an audio file to add it as a new track')
  await expect(page.getByRole('dialog', { name: 'Add Vox Hit.wav' })).toBeVisible()
  await expect(page.locator('#sample-summary')).toHaveText('Vox Hit.wav · 1.00 s · mono · 86 KB')
  await expect(page.locator('#sample-name')).toHaveValue('vox_hit')
  await expect(page.locator('#sample-kind')).toHaveValue('drum')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(page.locator('.track')).toHaveCount(6)
}

test('a project with samples opens from a smaller one after playback, and its samples load', async ({ page }) => {
  const check = await open(page)
  await addVox(page)
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.locator('#settings summary').click()
  await page.locator('#new').click()
  await expect(page.locator('.track')).toHaveCount(1)
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  // The page starts again on the small project, so the sample is not loaded yet.
  await page.reload()
  await expect(page.locator('#play')).toBeEnabled()
  await expect(page.locator('.track')).toHaveCount(1)
  await page.keyboard.press('Space')
  await expect(page.locator('#position')).not.toHaveText('01.1.1')
  await page.keyboard.press('Space')

  await page.locator('#settings summary').click()
  await page.locator('#open').click()
  await page.getByRole('button', { name: 'Open Glass Prelude' }).click()
  await expect(page.locator('.track')).toHaveCount(6)
  await expect(page.locator('#sounds-note')).toBeHidden()
  await page.locator('.track').nth(5).click()
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(page.locator('#sample-file-note')).toHaveText('Vox Hit.wav · 1.00 s · kept in this browser')
  check()
})

test('an audio file dropped on the Arranger becomes a track that plays from this browser, also after a reload',
  async ({ page }) => {
    const check = await open(page)
    await addVox(page)
    const added = await download(page)
    expect(added).toContain('// Vox hit\n  note("<[c2 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~] [~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]')
    expect(added).toContain('.s("vox_hit")\n    .gain(0.8).pan(0.5).orbit(5)\n)')
    await expect(page.locator('#sounds-note')).toBeHidden()

    // The track renders with the file's sound: a second of tone at the start, then silence.
    await page.locator('.track').nth(5).click()
    await page.locator('#settings summary').click()
    await page.getByRole('button', { name: 'Export audio or MIDI…' }).click()
    const exporter = page.getByRole('dialog', { name: 'Export audio or MIDI' })
    await exporter.getByLabel('Tracks').selectOption('track')
    const saved = page.waitForEvent('download')
    await exporter.getByRole('button', { name: 'Export', exact: true }).click()
    const render = readFileSync(await (await saved).path())
    await exporter.getByRole('button', { name: 'Cancel' }).click()
    const levels = await page.evaluate(async data => {
      const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
      const buffer = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(raw.buffer)
      const samples = buffer.getChannelData(0)
      const peak = (from: number, to: number) => samples.slice(from * 48000, to * 48000).reduce((a, b) => Math.max(a, Math.abs(b)), 0)
      return { tone: peak(0, 0.5), after: peak(1.2, 10) }
    }, render.toString('base64'))
    expect(levels.tone).toBeGreaterThan(0.1)
    expect(levels.after).toBeLessThan(0.001)

    // Undo takes the track away and redo brings it back, still playing its file.
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.locator('.track')).toHaveCount(5)
    expect(await download(page)).toBe(demo)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(page.locator('.track')).toHaveCount(6)
    await expect(page.locator('#sounds-note')).toBeHidden()

    await expect(page.locator('#save-state')).toHaveText('Saved locally')
    await page.reload()
    await expect(page.locator('#play')).toBeEnabled()
    await expect(page.locator('.track')).toHaveCount(6)
    await page.locator('.track').nth(5).click()
    await page.getByRole('button', { name: 'Inspector', exact: true }).click()
    await expect(page.locator('#sample-file-note')).toHaveText('Vox Hit.wav · 1.00 s · kept in this browser')
    await expect(page.locator('#sounds-note')).toBeHidden()

    // Live playback includes the sample track and keeps going.
    await page.locator('#play').click()
    await expect(page.locator('#play')).toHaveAccessibleName('Pause')
    const start = await page.locator('#position').innerText()
    await expect(page.locator('#position')).not.toHaveText(start)
    await page.locator('#play').click()
    await expect(page.locator('#error')).toBeHidden()
    check()
  })

test('the Inspector names a sample, sets its base note, trim and length, each as one undo step', async ({ page }) => {
  const check = await open(page)
  await addVox(page)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  const panel = inspector(page)
  await expect(panel.locator('#inspector-name')).toHaveText('Vox hit')
  await expect(panel.getByRole('combobox', { name: 'Vox hit sound' })).toHaveValue('vox_hit')

  // Without envelope calls a sample holds at full level. A decay alone lets it fade, and the faders show that.
  const reading = (label: string) => panel.locator('label.prop', { hasText: label }).locator('output')
  await expect(reading('Sustain')).toHaveText('100%')
  await expect(reading('Decay')).toHaveText('1 ms')
  await panel.getByRole('slider', { name: 'Decay' }).press('ArrowUp')
  await expect(reading('Sustain')).toHaveText('0%')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(reading('Sustain')).toHaveText('100%')

  // A name the REPL already has is refused, and Escape puts the name back.
  const name = panel.getByRole('textbox', { name: 'Vox hit sample name' })
  await name.fill('bd')
  await name.press('Enter')
  await expect(page.locator('#error')).toHaveText('bd is a sound Crust or the Strudel REPL already has. Choose another name.')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await name.press('Escape')
  await expect(name).toHaveValue('vox_hit')

  await name.fill('vox')
  await name.press('Enter')
  expect(await download(page)).toContain('.s("vox")')
  await expect(panel.getByRole('combobox', { name: 'Vox hit sound' })).toHaveValue('vox')
  await expect(page.locator('#sample-file-note')).toHaveText('Vox Hit.wav · 1.00 s · kept in this browser')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await download(page)).toContain('.s("vox_hit")')
  await expect(page.locator('#sample-file-note')).toHaveText('Vox Hit.wav · 1.00 s · kept in this browser')

  // A base note plays the recording in tune: c4 is two octaves above c2, so a quarter of the speed.
  const base = panel.getByRole('combobox', { name: 'Vox hit base note' })
  await base.selectOption('60')
  expect(await download(page)).toContain('.orbit(5)\n    .speed(0.25)\n)')
  await base.selectOption('57')
  expect(await download(page)).toContain('.speed(0.297302)')
  await base.selectOption('drum')
  expect(await download(page)).not.toContain('.speed(')

  const start = panel.getByRole('slider', { name: 'Start' })
  const end = panel.getByRole('slider', { name: 'End' })
  await start.press('PageUp')
  await end.press('PageDown')
  const trimmed = await download(page)
  expect(trimmed).toContain('.orbit(5)\n    .begin(0.125)\n    .end(0.875)\n)')
  // Start cannot pass End, since a sample that ends before it starts cannot play.
  await end.press('Home')
  await start.press('End')
  expect(await download(page)).toContain('.begin(0.125)\n    .end(0.126)\n)')
  await expect(page.locator('#error')).not.toContainText('.begin()')
  await page.keyboard.press('ControlOrMeta+z')

  // While the note lasts, the release decides where the sound stops, so End no longer applies.
  const plays = panel.getByRole('combobox', { name: 'Vox hit plays' })
  const vox = async () => (await download(page)).split('// Vox hit')[1]
  await plays.selectOption('held')
  expect(await vox()).toContain('.release(0.1)')
  await expect(end).toBeDisabled()
  await plays.selectOption('whole')
  expect(await vox()).not.toContain('.release(')
  await expect(end).toBeEnabled()
  check()
})

test('an audio file dropped on a track plays in tune there, the zip holds it, and a missing file loads again',
  async ({ page }) => {
    const check = await open(page)
    const lane = page.locator('.lane').nth(2)
    expect(await drag(page, lane, await audioFile(page, { name: 'Vox Hit.wav' }))).toBe('Drop an audio file to play it on Glass Keys')
    await expect(page.getByRole('dialog', { name: 'Play Vox Hit.wav on Glass Keys' })).toBeVisible()
    await expect(page.locator('#sample-kind')).toHaveValue('pitched')
    await expect(page.locator('#sample-base')).toHaveValue('60')
    await page.getByRole('button', { name: 'Play on Glass Keys' }).click()
    // The file is stored before the source names it.
    await expect.poll(() => download(page)).toContain('.s("vox_hit")')
    const played = await download(page)
    const changed = played.split('\n').filter(line => !demo.includes(line))
    expect(changed).toEqual([expect.stringContaining('.s("vox_hit")'), '    .speed(0.25),'])

    await page.locator('#settings summary').click()
    const saved = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export with samples (.zip)' }).click()
    const archive = await saved
    expect(archive.suggestedFilename()).toBe('Glass Prelude.zip')
    const files = unzipSync(readFileSync(await archive.path()))
    expect(Object.keys(files)).toEqual(['Glass Prelude.strudel', 'samples/vox_hit/vox_hit.wav', 'README.txt'])
    expect(new TextDecoder().decode(files['Glass Prelude.strudel'])).toBe(played)
    expect(files['samples/vox_hit/vox_hit.wav'].length).toBe(88244)
    expect(new TextDecoder().decode(files['README.txt'])).toContain('pick the samples folder')

    // The same text opened as a new project has no file yet. Its track stays silent until the file is loaded.
    await drag(page, page.locator('#devices'), await page.evaluateHandle(text => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([text.replace('// Glass Prelude', '// Elsewhere')], 'Elsewhere.strudel'))
      return transfer
    }, played))
    await expect(page.locator('#title')).toHaveText('Elsewhere')
    await expect(page.locator('#sounds-text')).toHaveText('This browser has no file for vox_hit, so its track stays silent. Load it in the Inspector.')
    await page.getByRole('button', { name: 'Inspector', exact: true }).click()
    await expect(page.locator('#sample-file-note')).toHaveText('This browser has no file for vox_hit, so its track is silent.')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Load its file…' }).click()
    await (await chooser).setFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(files['samples/vox_hit/vox_hit.wav']) })
    await expect(page.getByRole('dialog', { name: 'Load the file of vox_hit' })).toBeVisible()
    await expect(page.locator('#sample-name')).toHaveJSProperty('readOnly', true)
    await page.getByRole('button', { name: 'Load file' }).click()
    await expect(page.locator('#sounds-note')).toBeHidden()
    await expect(page.locator('#sample-file-note')).toHaveText('take.wav · 1.00 s · kept in this browser')
    check()
  })

test('files that cannot be samples are refused with a reason', async ({ page }) => {
  const check = await open(page)
  const arranger = page.locator('#arrangement .caption')
  await drag(page, arranger, await audioFile(page, { name: 'Broken.wav', raw: [1, 2, 3, 4] }))
  await expect(page.locator('#error')).toHaveText('This browser cannot decode the file. Try a WAV, FLAC, MP3 or Ogg file.')
  await drag(page, arranger, await audioFile(page, { name: 'Long.wav', seconds: 91, rate: 8000 }))
  await expect(page.locator('#error')).toHaveText('Choose a sample up to 90 seconds long. This one lasts 91 seconds.')
  await expect(dialog(page)).toBeHidden()

  // A name the project or the REPL already uses is refused in the dialog.
  await drag(page, arranger, await audioFile(page, { name: 'bd.wav' }))
  await expect(page.locator('#sample-name')).toHaveValue('bd_sample')
  await page.locator('#sample-name').fill('sine')
  await page.keyboard.press('Enter')
  await expect(page.locator('#sample-error')).toHaveText('sine is a sound Crust or the Strudel REPL already has. Choose another name.')
  await page.locator('#sample-name').fill('Kick')
  await page.keyboard.press('Enter')
  await expect(page.locator('#sample-error')).toHaveText('Use 2 to 32 lowercase letters, digits or _, starting with a letter.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.track')).toHaveCount(5)
  expect(await download(page)).toBe(demo)
  check()
})

test('a sample survives a reload in a browser that stores bytes but no files', async ({ page }) => {
  // What Safari does in a private window.
  await page.addInitScript(() => {
    const { prototype } = IDBObjectStore
    const put = prototype.put
    prototype.put = function (value, ...key) {
      if ((value as { blob?: unknown } | null)?.blob) throw new DOMException('No files here.', 'DataCloneError')
      return put.call(this, value, ...key)
    }
  })
  const check = await open(page)
  await addVox(page)
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  await page.reload()
  await page.locator('.track').nth(5).click()
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(page.locator('#sample-file-note')).toHaveText('Vox Hit.wav · 1.00 s · kept in this browser')
  await expect(page.locator('#sounds-note')).toBeHidden()
  check()
})

test('projects saved before samples existed open after the storage upgrade', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  // Rebuild the database as the previous version wrote it, with one project and the pointer to it.
  await page.route('**/blank.html', route => route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>blank</title>' }))
  const record = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open('crust-studio')
    request.onsuccess = () => {
      const all = request.result.transaction('projects').objectStore('projects').getAll()
      all.onsuccess = () => {
        request.result.close()
        resolve(all.result[0])
      }
    }
    request.onerror = () => reject(request.error)
  }))
  await page.goto('./blank.html')
  await page.evaluate(saved => new Promise<void>((resolve, reject) => {
    const removal = indexedDB.deleteDatabase('crust-studio')
    removal.onsuccess = () => {
      const request = indexedDB.open('crust-studio', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects', { keyPath: 'id' })
        request.result.createObjectStore('workspace')
      }
      request.onsuccess = () => {
        const project = { ...saved as Record<string, unknown> }
        project.source = String(project.source).replace('// Glass Prelude', '// Kept')
        project.title = 'Kept'
        const tx = request.result.transaction(['projects', 'workspace'], 'readwrite')
        tx.objectStore('projects').put(project)
        tx.objectStore('workspace').put({ active: project.id }, 'current')
        tx.oncomplete = () => {
          request.result.close()
          resolve()
        }
      }
      request.onerror = () => reject(request.error)
    }
    removal.onerror = () => reject(removal.error)
  }), record)
  await page.goto('./')
  await expect(page.locator('#title')).toHaveText('Kept')
  await expect(page.locator('#save-state')).toHaveText('Saved locally')
  const stores = await page.evaluate(() => new Promise<{ version: number, stores: string[] }>(resolve => {
    const request = indexedDB.open('crust-studio')
    request.onsuccess = () => {
      const db = request.result
      resolve({ version: db.version, stores: [...db.objectStoreNames] })
      db.close()
    }
  }))
  expect(stores).toEqual({ version: 2, stores: ['projects', 'samples', 'workspace'] })
})

test('a track with an own sample freezes', async ({ page }) => {
  const check = await open(page)
  await addVox(page)
  await page.locator('.track').nth(5).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Freeze track' }).click()
  await expect(page.locator('.track-name').nth(5)).toHaveAttribute('aria-description', 'Frozen')
  await page.getByRole('button', { name: 'Solo Vox hit' }).first().click()
  await page.getByRole('button', { name: 'Audio load', exact: true }).click()
  await page.locator('#play').click()
  await expect.poll(() => page.locator('.meter i').first().evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(0.3)
  await expect(page.locator('#load-voices')).toHaveText('0 of 48')
  check()
})
