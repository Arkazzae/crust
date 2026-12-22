import { presetsOf, presetVersion, type Device } from '../devices/devices.ts'
import { create } from './dom.ts'

/** The choice that leaves a device out of some bars. A saved preset may be named Off as well, so its value differs. */
export const offPreset = { value: ':off', label: 'Off' }

/**
 * Fill a preset menu: built-in presets, under headings when the device has them, then saved ones, then Custom. A menu
 * for some bars of the song starts with Off, except Nova's, which is the sound itself. One that starts a change has
 * nothing chosen.
 */
export function presetOptions(select: HTMLSelectElement, item: Device, kind: 'song' | 'bars' | 'start' = 'song') {
  const key = item.id + ':' + presetVersion() + ':' + kind
  if (select.dataset.presets === key) return
  select.dataset.presets = key
  const option = (name: string) => {
    const element = create('option', '', name)
    element.value = name
    return element
  }
  const group = (label: string, names: string[]) => {
    const element = create('optgroup')
    element.label = label
    element.append(...names.map(option))
    return element
  }
  const saved = Object.keys(presetsOf(item)).filter(name => !Object.hasOwn(item.presets, name))
  const custom = option(kind === 'start' ? 'Preset' : 'Custom')
  custom.disabled = true
  if (kind === 'start') {
    custom.value = ''
    custom.hidden = true
  }
  const off = option(offPreset.label)
  off.value = offPreset.value
  const builtIn = item.groups?.map(entry => group(entry.name, entry.presets)) ?? Object.keys(item.presets).map(option)
  select.replaceChildren(...kind === 'song' || item.sections ? [] : [off], ...builtIn, ...saved.length ? [group('Saved', saved)] : [], custom)
}
