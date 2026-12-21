import { isOwnName } from './samples.ts'

/**
 * Sampled instruments that load over the network. Crust uses the names the Strudel REPL loads by default,
 * from the same host, so an exported file plays there without a samples() call. Only packs with a stated
 * licence are listed.
 */
export const sampleHost = 'https://strudel.b-cdn.net/'

export type PackId = 'piano' | 'vcsl'

export interface Pack {
  id: PackId
  name: string
  map: string
  base: string
  licence: string
  credit: string
  source: string
}

export const packs: Record<PackId, Pack> = {
  piano: {
    id: 'piano', name: 'Salamander Grand Piano', map: sampleHost + 'piano.json', base: sampleHost + 'piano/',
    licence: 'CC BY 3.0', credit: 'Alexander Holm', source: 'https://archive.org/details/SalamanderGrandPianoV3',
  },
  vcsl: {
    id: 'vcsl', name: 'Versilian Community Sample Library', map: sampleHost + 'vcsl.json', base: sampleHost + 'VCSL/',
    licence: 'CC0 1.0', credit: 'Versilian Studios and contributors', source: 'https://github.com/sgossner/VCSL',
  },
}

export interface Sample {
  /** The name in .s(), as the Strudel REPL knows it. */
  name: string
  label: string
  pack: PackId
  /** A pitched sample follows the note. A hit plays at its recorded pitch on c2. */
  pitched: boolean
}

const pitched = (name: string, label: string, pack: PackId = 'vcsl'): Sample => ({ name, label, pack, pitched: true })
const hit = (name: string, label: string): Sample => ({ name, label, pack: 'vcsl', pitched: false })

export const sampleSounds: readonly Sample[] = [
  pitched('piano', 'Grand piano', 'piano'),
  pitched('marimba', 'Marimba'),
  pitched('vibraphone', 'Vibraphone'),
  pitched('glockenspiel', 'Glockenspiel'),
  pitched('kalimba', 'Kalimba'),
  pitched('harp', 'Harp'),
  pitched('sax', 'Tenor sax'),
  pitched('pipeorgan_quiet', 'Pipe organ'),
  pitched('harmonica', 'Harmonica'),
  pitched('tubularbells', 'Tubular bells'),
  pitched('recorder_alto_sus', 'Alto recorder'),
  hit('bassdrum1', 'Bass drum'),
  hit('snare_modern', 'Snare drum'),
  hit('hihat', 'Hi-hat'),
  hit('clap', 'Clap'),
  hit('cowbell', 'Cowbell'),
  hit('tambourine', 'Tambourine'),
  hit('conga', 'Conga'),
  hit('woodblock', 'Woodblock'),
  hit('shaker_small', 'Shaker'),
  hit('clash', 'Crash cymbal'),
]

export function sampleOf(name: string) {
  return sampleSounds.find(item => item.name === name)
}

/**
 * A drum: the local kick, a sampled hit, or an own sample without a base note. Each plays its recording as is on c2.
 */
export function isHit(name: string, controls?: { speed?: unknown }) {
  return name === 'sbd' || sampleOf(name)?.pitched === false || (isOwnName(name) && !controls?.speed)
}

/** The packs a set of sounds needs, each once. */
export function packsFor(names: readonly string[]) {
  return [...new Set(names.flatMap(name => sampleOf(name)?.pack ?? []))].map(id => packs[id])
}

// A downloaded map is data from another host. Keep only the listed sounds, with plain relative paths.
const mapLimit = 1_000_000
export type Bank = string[] | Record<string, string[]>

function path(value: unknown, pack: Pack) {
  if (typeof value !== 'string' || !value || value.length > 300 || /[\\?#\t\n\r]|:\/\/|^\/|(^|\/)\.\.(\/|$)/.test(value)) {
    throw new Error(`The ${pack.name} list has an unexpected file name.`)
  }
  const url = new URL(value, pack.base).href
  if (!url.startsWith(pack.base)) throw new Error(`The ${pack.name} list points outside its folder.`)
  return value
}

/** Check a pack's sample map and return the banks for its listed sounds. */
export function checkMap(pack: Pack, text: string): Record<string, Bank> {
  if (text.length > mapLimit) throw new Error(`The ${pack.name} list is larger than expected.`)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`The ${pack.name} list is not valid JSON.`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`The ${pack.name} list has an unexpected shape.`)
  const banks: Record<string, Bank> = {}
  for (const sound of sampleSounds.filter(item => item.pack === pack.id)) {
    const entry = (data as Record<string, unknown>)[sound.name]
    const list = (value: unknown) => (Array.isArray(value) ? value : [value]).map(item => path(item, pack))
    if (!sound.pitched && Array.isArray(entry) && entry.length) banks[sound.name] = list(entry)
    else if (sound.pitched && entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const notes = Object.entries(entry).filter(([note]) => !note.startsWith('_'))
      if (!notes.length || notes.some(([note]) => !/^[A-Ga-g](#|b|s)?-?\d$/.test(note))) {
        throw new Error(`The ${pack.name} list has unexpected notes for ${sound.name}.`)
      }
      banks[sound.name] = Object.fromEntries(notes.map(([note, value]) => [note, list(value)]))
    } else throw new Error(`The ${pack.name} list has no ${sound.label.toLowerCase()} (${sound.name}).`)
  }
  return banks
}

const chromas: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

/** A note name or sample map key as a MIDI number, read as SuperDough reads it: A0, c#4 or Ds4. */
export function keyMidi(key: string) {
  const [, pitch, accidental, octave] = /^([a-g])(#|b|s)?(-?\d)$/i.exec(key) ?? []
  if (!pitch) return undefined
  return (Number(octave) + 1) * 12 + chromas[pitch.toLowerCase()] + (accidental === 'b' ? -1 : accidental ? 1 : 0)
}

/**
 * The takes a sound needs for these MIDI notes. A hit needs its first take. A pitched sample needs the first take
 * of the key closest to each note, chosen as SuperDough chooses it, so the earlier key wins a tie. Keys keep their
 * order, so SuperDough picks the same key among these as among all of them.
 */
export function takesFor(bank: Bank, notes: Iterable<number>): Bank {
  if (Array.isArray(bank)) return bank.slice(0, 1)
  const keys = Object.keys(bank)
  const distance = (key: string, note: number) => Math.abs(keyMidi(key)! - note)
  const wanted = new Set([...new Set(notes)].map(note =>
    keys.reduce((best, key) => distance(key, note) < distance(best, note) ? key : best)))
  return Object.fromEntries(keys.filter(key => wanted.has(key)).map(key => [key, bank[key].slice(0, 1)]))
}

/** The paths in a bank, each once. */
export function pathsOf(bank: Bank) {
  return [...new Set(Array.isArray(bank) ? bank : Object.values(bank).flat())]
}
