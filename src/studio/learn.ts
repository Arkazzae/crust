import type { Parameter } from '../project/read.ts'

/** A control a MIDI device can move: one call of one track, as a dial or fader edits it. */
export type LearnTarget = { index: number, key: Parameter, name: string, fallback: number }
type Start = (target: LearnTarget) => boolean
let start: Start | undefined

/** Set what opening a dial's or fader's context menu does. It returns false to leave the browser's own menu. */
export function onLearn(handler: Start) {
  start = handler
}

/** Offer a dial or fader for MIDI learn from its context menu: a right-click, Shift F10 or the Menu key. */
export function learnable(element: HTMLElement, target: () => LearnTarget | undefined) {
  element.addEventListener('contextmenu', event => {
    const found = target()
    if (found && start?.(found)) event.preventDefault()
  })
  // Browsers on macOS open no context menu from the keyboard, so these keys work everywhere.
  element.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
    const found = target()
    if (!found || !start?.(found)) return
    event.preventDefault()
    event.stopPropagation()
  })
}
