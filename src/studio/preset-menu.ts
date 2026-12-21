import { presetsOf, presetVersion, type Device } from '../devices/devices.ts'
import { create } from './dom.ts'

/** Fill a preset menu: built-in presets, then saved ones, then Custom for anything else. */
export function presetOptions(select: HTMLSelectElement, item: Device) {
  const key = item.id + ':' + presetVersion()
  if (select.dataset.presets === key) return
  select.dataset.presets = key
  const option = (name: string) => {
    const element = create('option', '', name)
    element.value = name
    return element
  }
  const saved = Object.keys(presetsOf(item)).filter(name => !Object.hasOwn(item.presets, name))
  const custom = option('Custom')
  custom.disabled = true
  const group = create('optgroup')
  group.label = 'Saved'
  group.append(...saved.map(option))
  select.replaceChildren(...Object.keys(item.presets).map(option), ...saved.length ? [group] : [], custom)
}
