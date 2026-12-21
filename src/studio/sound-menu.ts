import { soundNames } from '../devices/devices.ts'
import { synths } from '../project/read.ts'
import { sampleSounds } from '../project/sounds.ts'
import { create } from './dom.ts'

/** Fill a sound menu: the local synths, then the sampled instruments that load over the network. */
export function soundOptions(select: HTMLSelectElement) {
  const option = (value: string, label: string) => Object.assign(create('option', '', label), { value })
  const local = create('optgroup')
  local.label = 'Synths'
  local.append(...synths.map(name => option(name, soundNames[name])))
  const sampled = create('optgroup')
  sampled.label = 'Sampled, from the network'
  sampled.append(...sampleSounds.map(item => option(item.name, item.label)))
  select.replaceChildren(local, sampled)
}
