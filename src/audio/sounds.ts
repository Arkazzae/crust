import { loadBuffer, samples } from '@strudel/webaudio'
import { checkMap, firstTakes, packs, sampleHost, sampleOf, type Bank, type Pack, type PackId } from '../project/sounds.ts'

const host = new URL(sampleHost).host
const banks = new Map<PackId, Promise<Record<string, Bank>>>()
const sounds = new Map<string, Promise<void>>()
const ready = new Set<string>()
// Samples decode in a context of their own, so they outlast the live context an export closes.
let decoder: OfflineAudioContext | undefined

export function isLoaded(name: string) {
  return ready.has(name)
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
    return checkMap(pack, text)
  })
}

/**
 * Fetch what the named sampled instruments need before they play. Each file is fetched once, here, and
 * SuperDough gets a local copy: its own loader would ask the host again, and it keeps a failed file for good.
 */
export function loadSounds(names: readonly string[], progress?: (done: number, total: number) => void) {
  const wanted = [...new Set(names)].filter(name => sampleOf(name) && !ready.has(name))
  let done = 0
  let total = 0
  return Promise.all(wanted.map(name => remember(sounds, name, async () => {
    const sample = sampleOf(name)!
    const pack = packs[sample.pack]
    const bank = firstTakes((await bankOf(pack))[name])
    const paths = [...new Set(Array.isArray(bank) ? bank : Object.values(bank).flat())]
    total += paths.length
    progress?.(done, total)
    decoder ??= new OfflineAudioContext(2, 1, 48000)
    const local = new Map<string, string>()
    try {
      await Promise.all(paths.map(async path => {
        const bytes = await (await request(pack.base + path)).arrayBuffer()
        const url = URL.createObjectURL(new Blob([bytes]))
        local.set(path, url)
        await loadBuffer(url, decoder!, name)
        progress?.(++done, total)
      }))
    } catch {
      for (const url of local.values()) URL.revokeObjectURL(url)
      throw new Error(`Could not load ${sample.label.toLowerCase()} from ${host}. Check your connection and try again.`)
    }
    const swap = (list: string[]) => list.map(path => local.get(path)!)
    await samples({ [name]: Array.isArray(bank) ? swap(bank) : Object.fromEntries(Object.entries(bank).map(([note, list]) => [note, swap(list)])) }, '')
    ready.add(name)
  })))
}
