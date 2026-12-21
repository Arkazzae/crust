import { controls, fromFraction } from '../devices/controls.ts'
import type { Parameter } from '../project/read.ts'
import { learnable } from './input.ts'

/**
 * A knob, fader or pedal of a MIDI device linked to one control of one track. The fallback is where the control
 * starts while the track has no call for it, as on its dial.
 */
export type Link = { channel: number, control: number, track: string, key: Parameter, fallback: number }

/** Links one project keeps. */
export const linkLimit = 64

const same = (a: Link, b: Link) => (a.channel === b.channel && a.control === b.control) || (a.track === b.track && a.key === b.key)

/** Add a link. One device control moves one Crust control, and one Crust control follows one device control. */
export function addLink(links: readonly Link[], link: Link) {
  return [...links.filter(item => !same(item, link)), link].slice(-linkLimit)
}

/** Check links read from storage. Anything malformed is dropped, as is a link a later one replaces. */
export function readLinks(data: unknown): Link[] {
  if (!Array.isArray(data)) return []
  let links: Link[] = []
  for (const item of data.slice(0, linkLimit)) {
    if (!item || typeof item !== 'object') continue
    const { channel, control, track, key, fallback } = item as Record<string, unknown>
    if (typeof channel !== 'number' || !Number.isInteger(channel) || channel < 1 || channel > 16) continue
    if (typeof control !== 'number' || !Number.isInteger(control) || control < 0 || !learnable(control)) continue
    if (typeof track !== 'string' || !track || typeof key !== 'string' || !controls.has(key as Parameter)) continue
    if (typeof fallback !== 'number' || !Number.isFinite(fallback)) continue
    links = addLink(links, { channel, control, track, key: key as Parameter, fallback })
  }
  return links
}

/** The value a controller position from 0 to 127 sets, across the control's whole dial. */
export function linkValue(key: Parameter, position: number) {
  return fromFraction(controls.get(key)!, position / 127)
}
