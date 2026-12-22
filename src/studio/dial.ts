import { fraction, fromFraction, quantize, reading, type Control } from '../devices/controls.ts'
import type { Session } from '../session/session.ts'
import { create } from './dom.ts'
import { learnable } from './learn.ts'

const keySteps: Record<string, number> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5,
}

export interface DialOptions {
  session: Session
  index: number
  control: Control
  /** The accessible name, such as Prism Cutoff. */
  name: string
  /** Shown and used as the starting point while the track has no call for this control. */
  fallback: number
  /** The value the track opened with. A double-click restores it. */
  original: number
  enabled: boolean
  /** Replaces the reading, for example with the names of the tracks Pump lowers. */
  describe?(value: number): { text: string, full: string, warn: boolean }
  report(error: unknown): void
  touched(): void
}

// A dial edits one Strudel argument. A drag auditions the sound and its release writes one revision.
export function bindDial(item: HTMLElement, options: DialOptions) {
  const { session, index, control, report } = options
  const unit = 10 ** -control.digits
  const dial = create('span', 'dial')
  dial.role = 'slider'
  dial.ariaLabel = options.name
  dial.ariaOrientation = 'vertical'
  item.querySelector('dt')!.append(dial)
  const value = () => session.controlAt(index, control.key) ?? options.fallback
  const mapped = () => session.project.tracks[index]?.controls[control.key] !== undefined

  // Hz controls also take typed values, so an exact cutoff is one entry away.
  let field: HTMLInputElement | undefined
  if (control.unit === 'hz' && control.digits === 0) {
    field = create('input')
    field.type = 'number'
    field.min = String(control.min)
    field.max = String(control.max)
    field.inputMode = 'numeric'
    field.ariaLabel = control.label + ' in Hz'
    field.title = `Enter ${control.label.toLowerCase()} in Hz`
    field.required = true
    item.querySelector('dd')!.replaceChildren(field, ' Hz')
  }

  function set(next: number) {
    try {
      session.setControl(index, control.key, next)
    } catch (error) {
      report(error)
    }
    options.touched()
    paint()
  }

  function paint() {
    const now = value()
    dial.ariaValueMin = String(Math.min(now, control.min))
    dial.ariaValueMax = String(Math.max(now, control.max))
    dial.ariaValueNow = String(now)
    const described = options.describe?.(now)
    dial.ariaValueText = described?.full ?? reading(control, now)
    item.style.setProperty('--angle', fraction(control, now) * 270 + 'deg')
    // A value SuperDough plays without the call is as real as a written one.
    item.classList.toggle('unmapped', !mapped() && control.rest === undefined)
    item.classList.toggle('warn', !!described?.warn)
    if (field && document.activeElement !== field) field.value = String(now)
    else if (!field) item.querySelector('dd')!.textContent = described?.text ?? reading(control, now)
  }

  if (!options.enabled) {
    dial.tabIndex = -1
    dial.ariaDisabled = 'true'
    if (field) field.disabled = true
    item.classList.add('disabled')
    paint()
    return { paint, cancel() {} }
  }

  dial.tabIndex = 0
  dial.title = 'Drag up or down. Hold Shift for fine control. Double-click to reset.'
  item.classList.add('editable')
  learnable(dial, () => ({ index, key: control.key, name: options.name, fallback: options.fallback }))
  if (field) {
    const input = field
    input.onfocus = () => input.select()
    input.onblur = () => {
      if (input.validity.valid && input.valueAsNumber !== value()) set(input.valueAsNumber)
      paint()
    }
    input.onkeydown = event => {
      if (event.key === 'Escape') {
        input.value = String(value())
        input.blur()
      } else if (event.key === 'Enter' && input.reportValidity()) input.blur()
    }
  }

  type Drag = { id: number, y: number, fraction: number, edit: ReturnType<Session['beginControl']> }
  let drag: Drag | undefined
  function end(commit = false) {
    if (!drag) return
    const { id, edit } = drag
    drag = undefined
    if (dial.hasPointerCapture(id)) dial.releasePointerCapture(id)
    item.classList.remove('dragging')
    try {
      if (commit) edit.finish()
      else edit.cancel()
    } catch (error) {
      report(error)
    }
    paint()
  }

  dial.onpointerdown = event => {
    if (drag || !event.isPrimary || event.button !== 0) return
    event.preventDefault()
    dial.focus({ preventScroll: true })
    try {
      const edit = session.beginControl(index, control.key, options.fallback)
      dial.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, y: event.clientY, fraction: fraction(control, edit.initial), edit }
      item.classList.add('dragging')
      options.touched()
    } catch (error) {
      report(error)
    }
  }
  dial.onpointermove = event => {
    if (event.pointerId !== drag?.id) return
    const delta = (drag.y - event.clientY) / (event.shiftKey ? 650 : 150)
    drag.y = event.clientY
    drag.fraction = Math.min(1, Math.max(0, drag.fraction + delta))
    drag.edit.move(fromFraction(control, drag.fraction))
    paint()
  }
  dial.onpointerup = event => { if (drag?.id === event.pointerId) end(true) }
  dial.onpointercancel = dial.onlostpointercapture = event => {
    if (drag?.id === event.pointerId) end()
  }
  dial.onblur = () => end()
  dial.onfocus = () => options.touched()
  dial.ondblclick = () => set(Math.min(control.max, Math.max(control.min, quantize(control, options.original))))
  dial.onkeydown = event => {
    if (event.key === 'Escape') end()
    if (drag || event.metaKey || event.ctrlKey || event.altKey) return
    const now = value()
    const delta = keySteps[event.key]
    let next: number
    if (event.key === 'Home') next = control.min
    else if (event.key === 'End') next = control.max
    else if (delta && event.shiftKey) next = quantize(control, now + Math.sign(delta) * unit)
    else if (delta) {
      next = fromFraction(control, fraction(control, now) + delta * 0.025)
      // A coarse step on a short range such as Bits still moves by at least one unit.
      if (next === now) next = quantize(control, now + Math.sign(delta) * unit)
    } else return
    event.preventDefault()
    event.stopPropagation()
    set(Math.min(control.max, Math.max(control.min, next)))
  }

  paint()
  return { paint, cancel: () => end() }
}
