import type { Master } from '../audio/master.ts'
import { newId } from '../project/identity.ts'
import type { OwnSample } from '../project/samples.ts'
import type { Link } from '../live/links.ts'
import type { TakeMode } from '../live/take.ts'
import type { SessionData } from '../session/session.ts'

export interface LocalProject extends SessionData {
  id: string
  title: string
  modified: number
  device: string
  code: boolean
  /** The mixer's master. Records from before it existed have none. */
  master?: Master
  /** The project's own samples. Their bytes are in the samples store, by hash. */
  samples?: OwnSample[]
  /** MIDI controls linked to dials and faders. Records from before Play live have none. */
  links?: Link[]
  revision: string
}

export interface Preferences {
  active: string
  elapsed: boolean
  devices: boolean
  roll: boolean
  mixer: boolean
  inspector: boolean
  browser: boolean
  keys: boolean
  /** Sampled instruments may load from the network. */
  network: boolean
  /** Sizes dragged in this browser, in rem. A missing size follows the window. */
  sizes?: Sizes
  /** Play live: the computer keys play notes, a program change picks a preset, and MIDI connects again. */
  keyboard: boolean
  programs: boolean
  midi: boolean
  /** The MIDI input to play from. Without one, every input plays. */
  midiInput?: { id: string, name: string }
  /** Recording replaces what the playhead passes or overdubs it, with a click on every beat or only to count in. */
  recordMode: TakeMode
  recordClick: boolean
  /** A click on every beat while the project plays, also through a take. */
  metronome: boolean
  /** Audio takes: bars, the latency in ms (null for what the browser reports) and its input, the input, the click. */
  voiceBars: number
  voiceLatency: number | null
  voiceLatencyInput: string
  voiceInput: string
  voiceClick: boolean
}

export type Sized = 'rail' | 'row' | 'lower' | 'inspector' | 'browser'
export type Sizes = Partial<Record<Sized, number>>

type Write = (project: LocalProject, preferences: Preferences, previous?: string) => Promise<void>
export type State = 'Saving…' | 'Saved locally' | 'Session only'
/** Content is true when the project itself is being saved, and not only what is on show. */
export type Report = (state: State, content?: boolean) => void

// Keep applied text, the optional draft and the active project pointer atomic.
// Compare revisions in the same transaction so a stale tab cannot erase a newer edit.
function writer(db: IDBDatabase): Write {
  return (project, preferences, previous) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['projects', 'workspace'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const projects = tx.objectStore('projects')
    const request = projects.get(project.id)
    request.onsuccess = () => {
      if (request.result?.revision !== previous) return tx.abort()
      projects.put(project)
      tx.objectStore('workspace').put(preferences, 'current')
    }
  })
}

function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('crust-studio', 2)
    let abandoned = false
    const timeout = setTimeout(fail, 2500)
    function fail() {
      abandoned = true
      clearTimeout(timeout)
      reject(new Error('Local storage unavailable'))
    }
    request.onblocked = request.onerror = fail
    // Each version adds stores to what an earlier one made, so a browser that saved projects keeps them.
    request.onupgradeneeded = event => {
      const db = request.result
      if (event.oldVersion < 1) {
        db.createObjectStore('projects', { keyPath: 'id' })
        db.createObjectStore('workspace')
      }
      if (event.oldVersion < 2) db.createObjectStore('samples', { keyPath: 'hash' })
    }
    request.onsuccess = () => {
      clearTimeout(timeout)
      const db = request.result
      if (abandoned) return db.close()
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

export async function openLibrary(report: Report) {
  try {
    const db = await connect()
    const tx = db.transaction(['projects', 'workspace'])
    const projects = tx.objectStore('projects').getAll()
    const workspace = tx.objectStore('workspace').get('current')
    const presets = tx.objectStore('workspace').get('presets')
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    return { ...library(report, writer(db), projects.result, workspace.result), presets: presets.result as unknown,
      savePresets: presetWriter(db), blobs: blobStore(db) }
  } catch {
    return { ...library(report), presets: undefined as unknown, savePresets: undefined, blobs: undefined }
  }
}

/** The bytes of own samples, once per content hash, shared by every project that uses them. */
export interface BlobStore {
  put(hash: string, blob: Blob): Promise<void>
  get(hashes: readonly string[]): Promise<Map<string, Blob>>
  /** Remove files no project names. A file stored in the last day stays, since another tab may be about to save it. */
  sweep(keep: ReadonlySet<string>): Promise<void>
}

function blobStore(db: IDBDatabase): BlobStore {
  const run = <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction('samples', mode)
    const result = work(tx.objectStore('samples'))
    tx.oncomplete = () => resolve(result())
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not store the sample.'))
  })
  const write = (record: { hash: string } & ({ blob: Blob } | { bytes: ArrayBuffer, type: string })) => run('readwrite', store => {
    store.put({ ...record, added: Date.now() })
    return () => undefined
  })
  return {
    async put(hash, blob) {
      try {
        await write({ hash, blob })
      } catch {
        // Safari keeps no files in a private window, but it keeps their bytes.
        await write({ hash, bytes: await blob.arrayBuffer(), type: blob.type })
      }
    },
    get: hashes => run('readonly', store => {
      const found = new Map<string, Blob>()
      for (const hash of new Set(hashes)) {
        const request = store.get(hash)
        request.onsuccess = () => {
          const { blob, bytes, type } = (request.result ?? {}) as { blob?: unknown, bytes?: unknown, type?: string }
          if (blob instanceof Blob) found.set(hash, blob)
          else if (bytes instanceof ArrayBuffer) found.set(hash, new Blob([bytes], { type }))
        }
      }
      return () => found
    }),
    sweep: keep => run('readwrite', store => {
      const recent = Date.now() - 24 * 60 * 60 * 1000
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const { hash, added } = cursor.value as { hash: string, added: number }
        if (!keep.has(hash) && !(added > recent)) cursor.delete()
        cursor.continue()
      }
      return () => undefined
    }),
  }
}

// Saved presets belong to this browser, not to a project.
function presetWriter(db: IDBDatabase) {
  return (list: unknown) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error)
    tx.objectStore('workspace').put(list, 'presets')
  })
}

export function library(report: Report, write?: Write, records: LocalProject[] = [], prefs?: Preferences) {
  const projects = new Map(records.map(project => [project.id, project]))
  // Records from earlier versions lack newer fields. Default each one on its own.
  const preferences: Preferences = {
    active: '', elapsed: false, devices: true, roll: false, mixer: false, keys: true, inspector: false, browser: false,
    network: false, keyboard: false, programs: true, midi: false, recordMode: 'replace', recordClick: true, metronome: false,
    voiceBars: 4, voiceLatency: null, voiceLatencyInput: '', voiceInput: '', voiceClick: false, ...prefs,
  }
  let tail = Promise.resolve()
  let latest = 0

  function save(data: Omit<LocalProject, 'revision'>) {
    const previous = projects.get(data.id)
    // Moving the cue or changing panels in another tab is harmless.
    const unchanged = previous?.source === data.source && previous.draft === data.draft
    const project = { ...data, revision: unchanged ? previous.revision : newId() }
    projects.set(project.id, project)
    preferences.active = project.id
    if (!write) return report('Session only')
    const workspace = { ...preferences }
    const token = ++latest
    report('Saving…', !unchanged || previous.modified !== data.modified)
    // A single queue also orders the active project pointer across rapid switches.
    tail = tail.then(async () => {
      if (!write) return
      try {
        await write(project, workspace, previous?.revision)
        if (token === latest) report('Saved locally')
      } catch {
        write = undefined
        report('Session only')
      }
    })
    return tail
  }

  return { projects, preferences, save }
}

export type Library = Awaited<ReturnType<typeof openLibrary>>
