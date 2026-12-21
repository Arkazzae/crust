import type { Master } from '../audio/master.ts'
import { newId } from '../project/identity.ts'
import type { SessionData } from '../session/session.ts'

export interface LocalProject extends SessionData {
  id: string
  title: string
  modified: number
  device: string
  code: boolean
  /** The mixer's master. Records from before it existed have none. */
  master?: Master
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
}

export type Sized = 'rail' | 'row' | 'devices' | 'roll' | 'mixer' | 'inspector' | 'browser'
export type Sizes = Partial<Record<Sized, number>>

type Write = (project: LocalProject, preferences: Preferences, previous?: string) => Promise<void>
export type State = 'Saving…' | 'Saved locally' | 'Session only'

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
    const request = indexedDB.open('crust-studio', 1)
    let abandoned = false
    const timeout = setTimeout(fail, 2500)
    function fail() {
      abandoned = true
      clearTimeout(timeout)
      reject(new Error('Local storage unavailable'))
    }
    request.onblocked = request.onerror = fail
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' })
      request.result.createObjectStore('workspace')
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

export async function openLibrary(report: (state: State) => void) {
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
      savePresets: presetWriter(db) }
  } catch {
    return { ...library(report), presets: undefined as unknown, savePresets: undefined }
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

export function library(report: (state: State) => void, write?: Write, records: LocalProject[] = [], prefs?: Preferences) {
  const projects = new Map(records.map(project => [project.id, project]))
  // Records from earlier versions lack newer fields. Default each one on its own.
  const preferences: Preferences = {
    active: '', elapsed: false, devices: true, roll: false, mixer: false, keys: true, inspector: false, browser: false,
    network: false, ...prefs,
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
    report('Saving…')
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
