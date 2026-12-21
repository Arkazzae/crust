import { measure, playsOwn, registerOwn } from '../audio/own.ts'
import { zip } from '../export/zip.ts'
import { noteName } from '../project/grid.ts'
import {
  baseNotes, extensionOf, isAudioFile, isOwnName, keptBy, nameProblem, sampleLimits, speedFor, suggestName, type OwnSample,
} from '../project/samples.ts'
import { isHit } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { safeName, save } from '../storage/files.ts'
import type { BlobStore } from '../storage/library.ts'
import { create, get } from './dom.ts'

/** Where a sample goes: a new track, one track's sound, or the missing file of a name the project already plays. */
export type SampleTarget = { kind: 'add' } | { kind: 'track', index: number } | { kind: 'relink', name: string }

export interface SampleActions {
  report(error: unknown): void
  /** The project's list of samples changed. Save it and refresh the sound menus. */
  changed(): void
  /** A sample became playable or stopped being so. */
  loaded(): void
  closeMenu(): void
}

const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
const seconds = (value: number) => value < 10 ? value.toFixed(2) + ' s' : value.toFixed(1) + ' s'
const size = (bytes: number) => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB'
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('')
const types: Record<string, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg' }

// Records come from this browser's storage, written by any version of Crust. Keep only well-formed ones.
function checked(records: unknown): OwnSample[] {
  if (!Array.isArray(records)) return []
  const seen = new Set<string>()
  return records.flatMap(item => {
    const { name, hash, file, type, seconds, bytes } = (item ?? {}) as Partial<OwnSample>
    const ok = typeof name === 'string' && isOwnName(name) && !seen.has(name) && typeof hash === 'string'
      && /^[0-9a-f]{64}$/.test(hash) && typeof file === 'string' && typeof type === 'string'
      && typeof seconds === 'number' && seconds > 0 && typeof bytes === 'number' && bytes > 0
    if (!ok) return []
    seen.add(name)
    return [{ name, hash, file: file.slice(0, 200), type: type.slice(0, 100), seconds, bytes }]
  })
}

/**
 * Own samples: audio files kept in this browser with the project. The source names them in .s(), and the project
 * record maps each name to a stored file. Nothing here goes over the network.
 */
export function mountSamples(session: Session, blobs: BlobStore | undefined, actions: SampleActions) {
  let samples: OwnSample[] = []
  // Every file this tab has stored or read, by hash, so samples play in a session without storage too.
  const memory = new Map<string, Blob>()
  let generation = 0
  let loading = 0
  // Registrations run one at a time, and one for a project that is no longer open is skipped.
  let queue = Promise.resolve()

  const byName = (name: string) => samples.find(item => item.name === name)
  const used = () => [...new Set(session.project.tracks.map(track => track.synth).filter(isOwnName))]
  const ready = (name: string) => playsOwn(name, byName(name)?.hash)

  function register(items: OwnSample[]) {
    const current = generation
    queue = queue.then(async () => {
      for (const item of items) {
        const blob = memory.get(item.hash)
        if (current !== generation || !blob) continue
        try {
          await registerOwn(item.name, item.hash, blob)
        } catch (error) {
          actions.report(error)
        }
      }
    })
    return queue
  }

  /** A project opened. Its samples load from this browser. Names its text no longer mentions are let go. */
  async function open(records: unknown) {
    const current = ++generation
    const text = session.project.source + (session.draft ?? '')
    samples = checked(records).filter(item => new RegExp(`["'\`]${item.name}["'\`]`).test(text))
    const wanted = samples.filter(item => !memory.has(item.hash)).map(item => item.hash)
    loading++
    actions.loaded()
    try {
      if (wanted.length && blobs) {
        for (const [hash, blob] of await blobs.get(wanted)) memory.set(hash, blob)
      }
    } catch (error) {
      actions.report(error)
    }
    if (current !== generation) return void loading--
    await register(samples)
    loading--
    actions.loaded()
  }

  // A stored file is written before the source names it, so a saved project never points at a file that is not kept.
  async function keep(item: OwnSample, blob: Blob) {
    memory.set(item.hash, blob)
    try {
      await blobs?.put(item.hash, blob)
    } catch {
      throw new Error('This browser could not store the sample. Free some space or export your work, then try again.')
    }
    samples = [...samples.filter(other => other.name !== item.name), item]
    await register([item])
  }

  const dialog = get<HTMLDialogElement>('sample-dialog')
  const form = get<HTMLFormElement>('sample-form')
  const nameInput = get<HTMLInputElement>('sample-name')
  const error = get('sample-error')
  const kind = get<HTMLSelectElement>('sample-kind')
  const base = get<HTMLSelectElement>('sample-base')
  const baseField = get('sample-base-field')
  base.replaceChildren(...baseNotes.map(note => Object.assign(create('option', '', noteName(note)), { value: String(note) })))
  kind.onchange = () => {
    baseField.hidden = kind.value !== 'pitched'
  }
  get('cancel-sample').onclick = () => dialog.close()
  let confirm: (() => Promise<void>) | undefined
  dialog.onclose = () => {
    confirm = undefined
  }
  form.onsubmit = event => {
    event.preventDefault()
    void confirm?.()
  }
  let request = 0

  /** A file was dropped or chosen. It is checked and measured, then the dialog says what will happen. */
  async function receive(file: File, target: SampleTarget) {
    const current = ++request
    try {
      if (!isAudioFile(file)) throw new RangeError('Choose a WAV, FLAC, MP3 or Ogg file.')
      if (file.size > sampleLimits.bytes) throw new RangeError(`Choose an audio file up to ${sampleLimits.bytes / 1024 / 1024} MB.`)
      if (target.kind !== 'relink' && session.dirty) throw new Error('Apply or revert the Code draft first.')
      if (target.kind === 'add' && session.project.tracks.length >= 8) {
        throw new RangeError('A project holds up to eight tracks. Remove one to add a sample.')
      }
      const bytes = await file.arrayBuffer()
      const hash = hex(await crypto.subtle.digest('SHA-256', bytes))
      const extension = extensionOf(file.name)
      const blob = new Blob([bytes], { type: types[extension] ?? file.type })
      const decoded = await measure(blob)
      if (current !== request) return
      if (decoded.seconds > sampleLimits.seconds) {
        throw new RangeError(`Choose a sample up to ${sampleLimits.seconds} seconds long. This one lasts ${Math.round(decoded.seconds)} seconds.`)
      }
      const others = keptBy(samples, used(), hash)
      if (others.count >= sampleLimits.count) throw new RangeError(`A project keeps up to ${sampleLimits.count} samples.`)
      if (others.seconds + decoded.seconds > sampleLimits.total) {
        throw new RangeError(`A project keeps up to ${sampleLimits.total / 60} minutes of samples. Remove a sample's tracks first.`)
      }
      show(file, { hash, blob, seconds: decoded.seconds, channels: decoded.channels }, target)
    } catch (problem) {
      if (current === request) actions.report(problem)
    }
  }

  type Measured = { hash: string, blob: Blob, seconds: number, channels: number }
  function show(file: File, measured: Measured, target: SampleTarget) {
    const { hash, blob } = measured
    const tracks = session.project.tracks
    const track = target.kind === 'track' ? tracks[target.index] : undefined
    // Names the project plays already belong to their files. The same file may come back under its own name.
    const same = samples.find(item => item.hash === hash)
    const taken = new Set([...used(), ...samples.map(item => item.name)].filter(name => byName(name)?.hash !== hash))
    get('sample-title').textContent = target.kind === 'relink' ? `Load the file of ${target.name}`
      : track ? `Play ${file.name} on ${track.name}` : `Add ${file.name}`
    get('sample-summary').textContent = [file.name, seconds(measured.seconds),
      measured.channels === 1 ? 'mono' : measured.channels === 2 ? 'stereo' : measured.channels + ' channels',
      size(blob.size)].join(' · ')
    nameInput.value = target.kind === 'relink' ? target.name : same?.name ?? suggestName(file.name, taken)
    nameInput.readOnly = target.kind === 'relink'
    // A drop on a pitched track plays in tune with its notes. Anything else plays as recorded.
    const pitched = !!track && !isHit(track.synth, track.controls)
    kind.value = pitched ? 'pitched' : 'drum'
    base.value = '60'
    get('sample-kind-field').hidden = target.kind === 'relink'
    baseField.hidden = target.kind === 'relink' || !pitched
    error.hidden = true
    nameInput.removeAttribute('aria-invalid')
    get('confirm-sample').textContent = target.kind === 'relink' ? 'Load file' : track ? 'Play on ' + track.name : 'Add track'
    get('sample-note').textContent = 'The file stays in this browser with the project. Crust never uploads it. '
      + 'Use Export with samples (.zip) to keep or move it.'
    const source = session.project.source
    confirm = async () => {
      const name = nameInput.value.trim()
      const problem = target.kind === 'relink' ? undefined : nameProblem(name, taken)
      if (problem) {
        error.textContent = problem
        error.hidden = false
        nameInput.setAttribute('aria-invalid', 'true')
        nameInput.focus()
        return
      }
      const chosen = kind.value === 'pitched' ? Number(base.value) : undefined
      dialog.close()
      try {
        if (target.kind !== 'relink' && session.project.source !== source) throw new Error('The project changed. Drop the file again.')
        await keep({ name, hash, file: file.name.slice(0, 200), type: blob.type, seconds: measured.seconds, bytes: blob.size }, blob)
        if (target.kind === 'add') session.addSampleTrack(name, chosen)
        else if (target.kind === 'track') {
          session.setControls(target.index, { speed: chosen === undefined ? null : speedFor(chosen), begin: null, end: null }, undefined, name)
        }
      } catch (problem) {
        actions.report(problem)
      } finally {
        actions.changed()
        actions.loaded()
      }
    }
    dialog.showModal()
    nameInput.select()
  }

  /** What counts against the project's limits: how many samples its tracks play, and how many seconds of them. */
  const room = () => keptBy(samples, used())

  /**
   * A recorded take becomes a new track that plays it once from the start of a bar, as one undo step. Returns the
   * new track's name. A take that cannot be kept throws, and its file is the caller's to offer.
   */
  async function addTake(blob: Blob, seconds: number, at: number) {
    if (session.dirty) throw new Error('A Code draft is open.')
    if (session.project.tracks.length >= 8) throw new RangeError('The project holds eight tracks already.')
    const kept = room()
    if (kept.count >= sampleLimits.count || kept.seconds + seconds > sampleLimits.total) {
      throw new RangeError('The project keeps as many samples as it may.')
    }
    const source = session.project.source
    const hash = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    const name = suggestName('take', new Set([...used(), ...samples.map(item => item.name)]))
    try {
      if (session.project.source !== source) throw new Error('The project changed while the take was saved.')
      await keep({ name, hash, file: name + '.wav', type: 'audio/wav', seconds, bytes: blob.size }, blob)
      if (session.project.source !== source) throw new Error('The project changed while the take was saved.')
      session.addSampleTrack(name, undefined, at)
      return session.project.tracks.at(-1)!.name
    } finally {
      actions.changed()
      actions.loaded()
    }
  }

  /** Every track that plays one sample plays it under another name. Undo brings the old name back, and it still plays. */
  function rename(from: string, to: string) {
    const item = byName(from)
    const taken = new Set([...used(), ...samples.map(other => other.name)].filter(name => name !== from && byName(name)?.hash !== item?.hash))
    const problem = nameProblem(to, taken)
    if (problem) throw new RangeError(problem)
    if (item && !byName(to)) samples = [...samples, { ...item, name: to }]
    session.renameSound(from, to)
    if (item) void register([{ ...item, name: to }]).then(actions.loaded)
    actions.changed()
  }

  /** The applied project with every sample it plays, laid out for the Strudel REPL's folder import. */
  async function exportZip() {
    const project = session.project
    const names = used()
    const missing = names.filter(name => !memory.has(byName(name)?.hash ?? ''))
    if (missing.length) {
      throw new Error(`The file of ${list(missing)} is not in this browser, so the archive cannot hold it. Load it in the Inspector first.`)
    }
    const title = safeName(project.title)
    const encoder = new TextEncoder()
    const files = await Promise.all(names.map(async name => {
      const item = byName(name)!
      // The REPL imports .ogg but not .oga. The bytes are the same.
      const extension = extensionOf(item.file).replace('oga', 'ogg') || 'wav'
      return { name: `samples/${name}/${name}.${extension}`, data: new Uint8Array(await memory.get(item.hash)!.arrayBuffer()) }
    }))
    const readme = [
      `${project.title}, exported from Crust.`,
      '',
      `${title}.strudel is the project as Strudel code.`,
      names.length ? `The samples folder holds the ${names.length === 1 ? 'audio file it plays' : `${names.length} audio files it plays`}, `
        + 'one folder per sound, each named as in .s().' : 'The project plays no samples of its own.',
      '',
      'To play it in the Strudel REPL at strudel.cc:',
      '1. Unzip this archive.',
      '2. In the REPL, open the sounds tab, choose to import a sounds folder and pick the samples folder.',
      '   The REPL names each sound after the folder it is in.',
      `3. Paste ${title}.strudel into the editor and play it.`,
      '',
      'Each sample plays at its recorded pitch on c2. A track that plays one in tune from another base note',
      'has a .speed() call that does it, and .begin() and .end() trim it.',
      '',
    ].join('\r\n')
    const archive = zip([
      { name: `${title}.strudel`, data: encoder.encode(project.source) },
      ...files,
      { name: 'README.txt', data: encoder.encode(readme) },
    ])
    save(title + '.zip', new Blob([archive], { type: 'application/zip' }))
  }

  // The gear menu and the Inspector choose files the way a drop would.
  const picker = get<HTMLInputElement>('sample-file')
  let pending: SampleTarget = { kind: 'add' }
  let pendingTrack = ''
  function choose(target: SampleTarget) {
    actions.closeMenu()
    pending = target
    pendingTrack = target.kind === 'track' ? session.project.tracks[target.index]?.id ?? '' : ''
    picker.click()
  }
  picker.onchange = () => {
    const file = picker.files?.[0]
    picker.value = ''
    if (!file) return
    if (pending.kind !== 'track') return void receive(file, pending)
    const index = session.project.tracks.findIndex(track => track.id === pendingTrack)
    if (index >= 0) void receive(file, { kind: 'track', index })
  }
  get('add-sample').onclick = () => choose({ kind: 'add' })
  get('export-zip').onclick = () => {
    actions.closeMenu()
    exportZip().catch(actions.report)
  }

  return {
    open,
    receive,
    choose,
    rename,
    exportZip,
    room,
    addTake,
    /** What to save with the project. */
    list: () => samples.map(item => ({ ...item })),
    /** The sample a name plays, if this project has its file. */
    info: (name: string) => byName(name),
    ready,
    /** Own samples the project plays whose file is not ready, and whether some are still loading. */
    missing: () => ({ names: used().filter(name => !ready(name)), loading: loading > 0 }),
  }
}

export type Samples = ReturnType<typeof mountSamples>
