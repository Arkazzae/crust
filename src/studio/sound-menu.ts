import { soundNames } from '../devices/devices.ts'
import { synths } from '../project/read.ts'
import { sampleSounds } from '../project/sounds.ts'
import { create } from './dom.ts'

const menus = new Set<HTMLSelectElement>()
let own: readonly string[] = []

const option = (value: string, label: string) => Object.assign(create('option', '', label), { value })

function fill(select: HTMLSelectElement) {
  const value = select.value
  const local = create('optgroup')
  local.label = 'Synths'
  local.append(...synths.map(name => option(name, soundNames[name])))
  const sampled = create('optgroup')
  sampled.label = 'Sampled, from the network'
  sampled.append(...sampleSounds.map(item => option(item.name, item.label)))
  const groups = [local, sampled]
  if (own.length) {
    const mine = create('optgroup')
    mine.label = 'Your samples, in this browser'
    mine.append(...own.map(name => option(name, name)))
    groups.push(mine)
  }
  select.replaceChildren(...groups)
  if (value) select.value = value
}

/** Fill a sound menu: the local synths, the sampled instruments that load over the network, then the project's own. */
export function soundOptions(select: HTMLSelectElement) {
  menus.add(select)
  fill(select)
}

/** The project's own sample names changed. Every sound menu lists them. */
export function setOwnSounds(names: readonly string[]) {
  const next = [...new Set(names)].sort()
  if (next.join() === own.join()) return
  own = next
  menus.forEach(fill)
}
