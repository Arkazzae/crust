import { tempoRange } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import { get } from './dom.ts'

const keySteps: Record<string, number> = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }
/** Pixels of a drag for one step, and how far the pointer moves before a press becomes a drag. */
const reach = 3
const slop = 3

const text = (bpm: number) => String(Number(bpm.toFixed(2)))
const limit = (bpm: number) => Math.min(tempoRange[1], Math.max(tempoRange[0], bpm))
/** One step up or down lands on whole beats a minute, or on tenths with Shift. */
function stepped(bpm: number, steps: number, fine: boolean) {
  const unit = fine ? 0.1 : 1
  const from = bpm / unit
  const first = steps > 0 ? Math.floor(from + 1e-6) : Math.ceil(from - 1e-6)
  return limit(Number(((first + steps) * unit).toFixed(2)))
}

export interface TempoActions {
  /** Hear a tempo while a drag goes on. The project does not have it yet. */
  audition(bpm: number): void
  /** Why the tempo cannot change now, such as a take that is recording. */
  blocked(): string | undefined
  report(error: unknown): void
}

/** The tempo in the display. Click it to type, drag it up or right to go faster, or use the arrow keys. */
export function mountTempo(session: Session, actions: TempoActions) {
  const input = get<HTMLInputElement>('bpm')
  let drag: { id: number, x: number, y: number, from: number, value: number, moved: boolean } | undefined
  let typed = false
  input.ariaValueMin = String(tempoRange[0])
  input.ariaValueMax = String(tempoRange[1])

  // The field is as wide as its number. A long one is smaller on phones.
  function size() {
    input.style.setProperty('--digits', String(Math.max(3, input.value.length)))
    input.classList.toggle('long', input.value.length > 3)
  }

  function paint(bpm = session.project.bpm) {
    input.value = input.ariaValueNow = text(bpm)
    typed = false
    size()
  }

  function set(bpm: number) {
    try {
      const reason = actions.blocked()
      if (reason) throw new Error(reason)
      session.setTempo(bpm)
    } catch (error) {
      actions.report(error)
    }
    actions.audition(session.project.bpm)
    paint()
  }

  function commit() {
    if (!typed) return
    // A decimal comma is as good as a point.
    const value = input.value.trim().replace(',', '.')
    if (value && Number.isFinite(Number(value))) set(Number(value))
    else paint()
  }

  input.oninput = () => {
    typed = true
    size()
  }
  input.onfocus = () => input.select()
  input.onblur = commit
  input.onkeydown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const steps = keySteps[event.key]
    if (steps) {
      event.preventDefault()
      commit()
      set(stepped(session.project.bpm, steps, event.shiftKey))
      input.select()
    } else if (event.key === 'Enter') input.blur()
    else if (event.key === 'Escape') {
      event.stopPropagation()
      paint()
      input.blur()
    }
  }

  // A press that moves is a drag. One that does not puts the caret in the field, as a click on any field does.
  input.onpointerdown = event => {
    if (drag || !event.isPrimary || event.button !== 0 || document.activeElement === input) return
    event.preventDefault()
    input.setPointerCapture(event.pointerId)
    const { bpm } = session.project
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: bpm, value: bpm, moved: false }
  }
  input.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return
    // The display is at the top of the window, with little room above it, so moving right counts as well.
    const up = drag.y - event.clientY + event.clientX - drag.x
    if (!drag.moved) {
      if (Math.abs(up) <= slop) return
      const reason = session.dirty ? 'Apply or revert the Code draft first.' : actions.blocked()
      if (reason) {
        end(false)
        return actions.report(new Error(reason))
      }
      drag.moved = true
      input.classList.add('dragging')
    }
    const steps = Math.trunc(up / reach)
    const value = steps ? stepped(drag.from, steps, event.shiftKey) : drag.from
    if (value === drag.value) return
    drag.value = value
    actions.audition(value)
    paint(value)
  }
  function end(keep: boolean) {
    if (!drag) return
    const { id, value, moved, from } = drag
    drag = undefined
    input.classList.remove('dragging')
    if (input.hasPointerCapture(id)) input.releasePointerCapture(id)
    if (!moved) {
      if (keep) input.focus()
    } else if (keep && value !== from) set(value)
    else {
      actions.audition(session.project.bpm)
      paint()
    }
  }
  input.onpointerup = event => { if (event.pointerId === drag?.id) end(true) }
  input.onpointercancel = input.onlostpointercapture = () => end(false)

  paint()
  return {
    /** The project has another tempo, or another project opened. */
    render() {
      if (drag) end(false)
      paint()
    },
  }
}
