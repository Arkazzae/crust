import { loadBuffer, samples } from '@strudel/webaudio'
import { checkMap, packs, pathsOf, sampleHost, sampleOf, takesFor, type Bank, type Pack, type PackId } from '../project/sounds.ts'

const host = new URL(sampleHost).host
const banks = new Map<PackId, Promise<Record<string, Bank>>>()
// The checked maps, once they arrive, so readiness can be read without waiting.
const known = new Map<PackId, Record<string, Bank>>()
// A local copy of each file, by its URL on the sample host.
const files = new Map<string, Promise<string>>()
const local = new Map<string, string>()
// The sounds registered with SuperDough, each with the takes that have loaded, at least one.
const registered = new Map<string, Bank>()
// Samples decode in a context of their own, so they outlast the live context an export closes.
let decoder: OfflineAudioContext | undefined

/** The sampled sounds a project plays, with the MIDI notes each one plays. */
export type Wants = ReadonlyMap<string, ReadonlySet<number>>

/** Whether a sound has any recording ready, so its track can play. */
export function hasSound(name: string) {
  return registered.has(name)
}

/** The local copies of a sound's recordings, as SuperDough takes them. */
export function loadedBank(name: string) {
  return registered.get(name)
}

/** Whether every recording these notes need is ready. False until the pack's list has arrived. */
export function isReady(name: string, notes: ReadonlySet<number>) {
  const sample = sampleOf(name)
  if (!sample) return true
  const pack = packs[sample.pack]
  const bank = known.get(pack.id)?.[name]
  return !!bank && pathsOf(takesFor(bank, notes)).every(path => local.has(pack.base + path))
}

// No cookies and no referrer: the sample host learns only that a file was asked for.
function request(url: string) {
  return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30_000) })
    .then(response => {
      if (!response.ok) throw new Error(String(response.status))
      return response
    })
}

// A failed request is forgotten, so the next attempt asks again.
function remember<K, T>(cache: Map<K, Promise<T>>, key: K, load: () => Promise<T>) {
  let pending = cache.get(key)
  if (!pending) {
    pending = load()
    cache.set(key, pending)
    pending.catch(() => cache.delete(key))
  }
  return pending
}

function bankOf(pack: Pack) {
  return remember(banks, pack.id, async () => {
    let text: string
    try {
      text = await (await request(pack.map)).text()
    } catch {
      throw new Error(`Could not load the ${pack.name} list from ${host}. Check your connection and try again.`)
    }
    const checked = checkMap(pack, text)
    known.set(pack.id, checked)
    return checked
  })
}

// SuperDough gets a local copy of each file. Its own loader would ask the host again and keep a failed file for good.
function fileOf(url: string, name: string) {
  return remember(files, url, async () => {
    const bytes = await (await request(url)).arrayBuffer()
    const copy = URL.createObjectURL(new Blob([bytes]))
    decoder ??= new OfflineAudioContext(2, 1, 48000)
    try {
      await loadBuffer(copy, decoder, name)
    } catch (error) {
      URL.revokeObjectURL(copy)
      throw error
    }
    local.set(url, copy)
    return copy
  })
}

// Register every take loaded so far in the map's order, so SuperDough picks among them as it would among all keys.
async function register(name: string, pack: Pack, bank: Bank) {
  const copies = (list: string[]) => list.slice(0, 1).flatMap(path => local.get(pack.base + path) ?? [])
  const ready: Bank = Array.isArray(bank) ? copies(bank)
    : Object.fromEntries(Object.entries(bank).flatMap(([key, list]) => copies(list).length ? [[key, copies(list)]] : []))
  if (!pathsOf(ready).length) return
  await samples({ [name]: ready }, '')
  registered.set(name, ready)
}

/**
 * Fetch the recordings these sounds need for their notes. Only the keys the notes use load, as in the
 * Strudel REPL, so a piano part needs a few files rather than every key.
 */
export async function loadSounds(wants: Wants, progress?: (done: number, total: number) => void) {
  let done = 0
  let total = 0
  // Every file settles before this returns, so the takes that did load can play while the rest wait for another try.
  const sounds = await Promise.allSettled([...wants].filter(([name]) => sampleOf(name)).map(async ([name, notes]) => {
    const sample = sampleOf(name)!
    const pack = packs[sample.pack]
    const bank = (await bankOf(pack))[name]
    const urls = pathsOf(takesFor(bank, notes)).map(path => pack.base + path).filter(url => !local.has(url))
    total += urls.length
    progress?.(done, total)
    const files = await Promise.allSettled(urls.map(async url => {
      await fileOf(url, name)
      progress?.(++done, total)
    }))
    await register(name, pack, bank)
    if (files.some(file => file.status === 'rejected')) {
      throw new Error(`Could not load ${sample.label.toLowerCase()} from ${host}. Check your connection and try again.`)
    }
  }))
  const failed = sounds.find(sound => sound.status === 'rejected')
  if (failed) throw failed.reason
}
