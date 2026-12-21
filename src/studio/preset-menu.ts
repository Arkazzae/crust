import { presetsOf, presetVersion, type Device } from '../devices/devices.ts'
import { create } from './dom.ts'

/** Fill a preset menu: built-in presets, under headings when the device has them, then saved ones, then Custom. */
export function presetOptions(select: HTMLSelectElement, item: Device) {
  const key = item.id + ':' + presetVersion()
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
  const custom = option('Custom')
  custom.disabled = true
  const builtIn = item.groups?.map(entry => group(entry.name, entry.presets)) ?? Object.keys(item.presets).map(option)
  select.replaceChildren(...builtIn, ...saved.length ? [group('Saved', saved)] : [], custom)
}
