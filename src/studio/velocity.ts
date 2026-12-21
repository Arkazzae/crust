import type { Voice } from '../audio/score.ts'
import { isOnset, pitchesOf, roundLevel } from '../project/grid.ts'
import { create, get } from './dom.ts'
import type { BarEditor } from './keys.ts'

const nudges: Record<string, number> = { ArrowUp: 0.05, ArrowDown: -0.05, PageUp: 0.25, PageDown: -0.25 }
const percent = (value: number) => Math.round(value * 100)

// The velocity lane under the piano roll. Each note's first step has a handle from 0 to 100%.
// A drag sets the notes it passes and writes them on release. Arrow keys change one note at a time.
export function mountVelocity(editor: BarEditor) {
  const { session } = editor
  const lane = get('velocity')
  let track: Voice | undefined
  let bar = -1
  let slots: HTMLElement[] = []
  // The step whose handle is in the tab order.
  let cursor = 0
  let drag: { id: number, values: number[], changed: boolean, last?: { step: number, value: number } } | undefined

  const index = () => session.selected
  const tokens = () => session.notesAt(index(), bar)
  const values = () => drag?.values ?? session.velocitiesAt(index(), bar)

  function render(next: Voice, at: number) {
    track = next
    bar = at
    const focused = lane.contains(document.activeElement)
    const label = create('b', '', 'VEL')
    label.title = 'Velocity: how hard each note plays'
    if (!track.grid) {
      slots = []
      lane.style.setProperty('--steps', '16')
      lane.replaceChildren(label)
      return
    }
    const notes = tokens()
    const levels = values()
    const onsets = notes.flatMap((token, step) => isOnset(token) ? [step] : [])
    if (!onsets.includes(cursor)) cursor = onsets.find(step => step > cursor) ?? onsets.at(-1) ?? 0
    lane.style.setProperty('--steps', String(notes.length))
    slots = notes.map((token, step) => {
      const slot = create('span', 'slot')
      slot.classList.toggle('beat', step % (notes.length / 4) === 0)
      if (!isOnset(token)) return slot
      const handle = create('span', 'level')
      const value = percent(levels[step])
      handle.setAttribute('role', 'slider')
      handle.setAttribute('aria-label', `Velocity, step ${step + 1}, ${pitchesOf(token).join(' ')}`)
      handle.setAttribute('aria-valuemin', '0')
      handle.setAttribute('aria-valuemax', '100')
      handle.setAttribute('aria-valuenow', String(value))
      handle.setAttribute('aria-valuetext', `${value}%`)
      handle.title = `Velocity ${value}%`
      handle.tabIndex = step === cursor ? 0 : -1
      handle.style.setProperty('--level', String(levels[step]))
      handle.append(create('i'))
      handle.onkeydown = event => key(event, step)
      slot.append(handle)
      return slot
    })
    lane.replaceChildren(label, ...slots)
    if (focused) handleAt(cursor)?.focus({ preventScroll: true })
  }

  const handleAt = (step: number) => slots[step]?.querySelector<HTMLElement>('.level')

  function key(event: KeyboardEvent, step: number) {
    if (event.altKey || event.metaKey || event.ctrlKey || drag) return
    const onsets = tokens().flatMap((token, i) => isOnset(token) ? [i] : [])
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const at = onsets.indexOf(step) + (event.key === 'ArrowLeft' ? -1 : 1)
      if (at < 0 || at >= onsets.length) return
      handleAt(step)!.tabIndex = -1
      cursor = onsets[at]
      handleAt(cursor)!.tabIndex = 0
      handleAt(cursor)!.focus()
      return
    }
    const current = values()[step]
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? 1
      : nudges[event.key] === undefined ? undefined : roundLevel(current + nudges[event.key])
    if (target === undefined) return
    event.preventDefault()
    cursor = step
    if (target === current) return
    const next = [...values()]
    next[step] = target
    editor.velocity(next)
  }

  // The value under the pointer, from the bottom of the lane at 0 to its top at 1.
  function point(event: PointerEvent) {
    const first = slots[0].getBoundingClientRect()
    const step = Math.floor((event.clientX - first.left) / first.width)
    const value = roundLevel(1 - (event.clientY - first.top - 4) / (first.height - 4))
    return { step, value }
  }

  function paintDrag() {
    if (track) render(track, bar)
  }

  function end(commit: boolean) {
    const active = drag
    if (!active) return
    drag = undefined
    if (commit && active.changed) editor.velocity(active.values)
    else paintDrag()
  }

  // A fast drag can skip steps between two pointer events. The notes it passed take values on a line between them.
  function set(event: PointerEvent) {
    const active = drag
    if (active?.id !== event.pointerId) return
    const notes = tokens()
    const here = point(event)
    const step = Math.max(0, Math.min(notes.length - 1, here.step))
    const from = active.last ?? { step, value: here.value }
    active.last = { step, value: here.value }
    let changed = false
    for (let at = Math.min(from.step, step); at <= Math.max(from.step, step); at++) {
      const value = step === from.step ? here.value
        : roundLevel(from.value + (here.value - from.value) * (at - from.step) / (step - from.step))
      if (!isOnset(notes[at]) || active.values[at] === value) continue
      active.values[at] = value
      changed = true
      cursor = at
    }
    if (!changed) return
    active.changed = true
    paintDrag()
  }

  lane.onpointerdown = event => {
    if (!track?.grid || drag || !event.isPrimary || event.button !== 0 || !slots.length) return
    event.preventDefault()
    editor.engage()
    drag = { id: event.pointerId, values: [...session.velocitiesAt(index(), bar)], changed: false }
    lane.setPointerCapture(event.pointerId)
    set(event)
  }
  lane.onpointermove = set
  lane.onpointerup = event => {
    if (drag?.id === event.pointerId) end(true)
  }
  lane.onpointercancel = lane.onlostpointercapture = event => {
    if (drag?.id === event.pointerId) end(false)
  }
  lane.onkeydown = event => {
    if (event.key === 'Escape' && drag) end(false)
  }

  return { render }
}
