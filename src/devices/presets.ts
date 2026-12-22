import { synths, type Parameter } from '../project/read.ts'
import { sampleOf } from '../project/sounds.ts'
import { validate } from './controls.ts'
import { devices, setUserPresets, userPresets, type Device, type Preset, type UserPreset } from './devices.ts'

export const presetLimit = 200
const nameLimit = 40
const format = 'crust-presets'

let persist: (list: UserPreset[]) => void = () => {}

/** Called with the whole list after every change. */
export function persistPresets(write: (list: UserPreset[]) => void) {
  persist = write
}

export function checkName(item: Device, text: string) {
  const name = text.trim().replace(/\s+/g, ' ')
  if (!name || name.length > nameLimit || /[\x00-\x1f]/.test(name)) throw new RangeError(`Use 1 to ${nameLimit} characters for the name.`)
  if (name === 'Custom' || Object.hasOwn(item.presets, name)) throw new RangeError(`${item.name} already has a preset called ${name}.`)
  return name
}

const tidy = (name: string) => name.trim().replace(/\s+/g, ' ')

// A newer Crust can add a built-in preset with the name of one someone saved. Theirs keeps its values under a new
// name that no other preset in the same list uses.
function freeName(item: Device, name: string, taken: Set<string>) {
  if (!Object.hasOwn(item.presets, tidy(name))) return name
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' (saved)' : ` (saved ${n})`
    const candidate = tidy(name).slice(0, nameLimit - suffix.length).trimEnd() + suffix
    if (!Object.hasOwn(item.presets, candidate) && !taken.has(item.id + '\n' + candidate)) return candidate
  }
}

// The names a list from storage or a file already uses, so a renamed preset never replaces another one.
function namesIn(list: unknown[]) {
  return new Set(list.flatMap(entry => {
    const { device, name } = (entry ?? {}) as Record<string, unknown>
    return typeof name === 'string' ? [device + '\n' + tidy(name)] : []
  }))
}

// A preset is data from storage or a file. Check every value before it reaches a track.
// A name the user types must be free. One from storage or a file moves aside for a built-in preset.
function checkPreset(entry: unknown, taken?: Set<string>): UserPreset {
  if (!entry || typeof entry !== 'object') throw new RangeError('Each preset needs a device, a name and values.')
  const { device, name, values } = entry as Record<string, unknown>
  const item = devices.find(candidate => candidate.id === device)
  if (!item) throw new RangeError(`Crust has no device called ${String(device)}.`)
  if (typeof name !== 'string') throw new RangeError('Each preset needs a name.')
  const checked = checkName(item, taken ? freeName(item, name, taken) : name)
  taken?.add(item.id + '\n' + checked)
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new RangeError(`Check the values of ${checked}.`)
  const preset: Preset = {}
  for (const [key, value] of Object.entries(values)) {
    if (key === 'sound') {
      const known = typeof value === 'string' && ((synths as readonly string[]).includes(value) || !!sampleOf(value))
      if (item.id !== 'nova' || !known) throw new RangeError(`Check the sound of ${checked}.`)
      preset.sound = value
      continue
    }
    // A preset leaves a kept control, such as the track Pump lowers, as it is.
    if (item.keeps?.includes(key as Parameter)) continue
    const control = item.controls.find(c => c.key === key)
    if (!control || typeof value !== 'number') throw new RangeError(`${item.name} has no control ${key}.`)
    validate(control, value)
    preset[key as Parameter] = value
  }
  const missing = (c: Device['controls'][number]) => preset[c.key] === undefined && c.rest === undefined && !item.keeps?.includes(c.key)
  if (item.id === 'nova' ? !preset.sound : item.controls.some(missing)) {
    throw new RangeError(`${checked} needs ${item.id === 'nova' ? 'a sound' : 'a value for every control'}.`)
  }
  return { device: item.id, name: checked, values: preset }
}

/** Read presets from storage or an exported file. Later entries replace earlier ones with the same name. */
export function readPresets(data: unknown): UserPreset[] {
  const list = Array.isArray(data) ? data
    : data && typeof data === 'object' && (data as Record<string, unknown>).format === format
      ? (data as Record<string, unknown>).presets : undefined
  if (!Array.isArray(list)) throw new RangeError('Choose a Crust presets file.')
  if (list.length > presetLimit) throw new RangeError(`A file holds up to ${presetLimit} presets.`)
  const merged = new Map<string, UserPreset>()
  const taken = namesIn(list)
  for (const entry of list) {
    const preset = checkPreset(entry, taken)
    merged.set(preset.device + '\n' + preset.name, preset)
  }
  return [...merged.values()]
}

export function presetFile(list = userPresets()) {
  return JSON.stringify({ format, version: 1, presets: list }, null, 2) + '\n'
}

function replace(list: UserPreset[]) {
  setUserPresets(list)
  persist(userPresets())
}

export function savePreset(item: Device, name: string, values: Preset) {
  const preset = checkPreset({ device: item.id, name, values })
  const rest = userPresets().filter(entry => entry.device !== item.id || entry.name !== preset.name)
  if (rest.length >= presetLimit) throw new RangeError(`Keep up to ${presetLimit} presets. Delete one first.`)
  replace([...rest, preset])
  return preset.name
}

export function deletePreset(device: string, name: string) {
  replace(userPresets().filter(entry => entry.device !== device || entry.name !== name))
}

/** Add presets from a file. Ones with the same device and name are replaced. */
export function importPresets(data: unknown) {
  const incoming = readPresets(data)
  const key = (entry: UserPreset) => entry.device + '\n' + entry.name
  const names = new Set(incoming.map(key))
  const list = [...userPresets().filter(entry => !names.has(key(entry))), ...incoming]
  if (list.length > presetLimit) throw new RangeError(`Keep up to ${presetLimit} presets. Delete some first.`)
  replace(list)
  return incoming.length
}

/** Restore saved presets. An invalid entry is skipped rather than blocking the Studio. */
export function loadPresets(data: unknown) {
  const kept: UserPreset[] = []
  const list = Array.isArray(data) ? data.slice(0, presetLimit) : []
  const taken = namesIn(list)
  for (const entry of list) {
    try {
      kept.push(checkPreset(entry, taken))
    } catch {
      // A preset from an older version may no longer fit a dial. Skip it.
    }
  }
  setUserPresets(kept)
}
