import { hasMidi } from '../live/access.ts'
import type { Parameter } from '../project/read.ts'
import type { MenuItem } from './menu.ts'

/** A control a MIDI device can move: one call of one track, as a dial or fader edits it. */
export type LearnTarget = { index: number, key: Parameter, name: string, fallback: number }
type Start = (target: LearnTarget) => void
let start: Start | undefined
const targets = new WeakMap<Element, () => LearnTarget | undefined>()

/** Set what choosing Link to MIDI control does. */
export function onLearn(handler: Start) {
  start = handler
}

/** Offer a dial or fader for MIDI learn. Its context menu gets the item. */
export function learnable(element: HTMLElement, target: () => LearnTarget | undefined) {
  targets.set(element, target)
}

/** The context menu item that links a dial or fader to the next MIDI control that moves, if it can have one. */
export function learnItem(element: Element | null | undefined, label = 'Link to MIDI control…'): MenuItem | false {
  const target = element && targets.get(element)?.()
  if (!target || !start || !hasMidi()) return false
  const begin = start
  return { label, run: () => begin(target) }
}
