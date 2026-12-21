import { control, fraction, fromFraction, quantize, reading } from '../devices/controls.ts'
import type { Parameter } from '../project/read.ts'
import type { Session } from '../session/session.ts'

const keySteps: Record<string, number> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5,
}
const resolution = 1000

export interface FaderOptions {
  session: Session
  index: number
  key: Parameter
  /** The value Strudel uses while the track has no call for this control. */
  fallback: number
  output?: HTMLElement
  report(error: unknown): void
}

// A fader edits one Strudel argument like a dial. Dragging auditions it and release writes one revision.
export function bindFader(input: HTMLInputElement, options: FaderOptions) {
  const { session, index, key, report } = options
  const item = control(key)
  const unit = 10 ** -item.digits
  input.type = 'range'
  input.min = '0'
  input.max = String(resolution)
  input.step = '1'
  const value = () => session.controlAt(index, key) ?? options.fallback
  let edit: ReturnType<Session['beginControl']> | undefined

  function paint() {
    const now = value()
    const part = fraction(item, now)
    if (!edit) input.valueAsNumber = Math.round(part * resolution)
    input.ariaValueText = reading(item, now)
    input.style.setProperty('--fill', part * 100 + '%')
    if (options.output) options.output.textContent = reading(item, now)
  }

  function finish() {
    const active = edit
    edit = undefined
    try {
      active?.finish()
    } catch (error) {
      report(error)
    }
    paint()
  }

  input.oninput = () => {
    try {
      edit ??= session.beginControl(index, key, options.fallback)
      edit.move(fromFraction(item, input.valueAsNumber / resolution))
    } catch (error) {
      edit = undefined
      report(error)
    }
    paint()
  }
  input.onchange = finish
  input.onblur = finish
  input.onkeydown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const now = value()
    const delta = keySteps[event.key]
    let next: number
    if (event.key === 'Home') next = item.min
    else if (event.key === 'End') next = item.max
    else if (delta && event.shiftKey) next = quantize(item, now + Math.sign(delta) * unit)
    else if (delta) {
      next = fromFraction(item, fraction(item, now) + delta * 0.025)
      if (next === now) next = quantize(item, now + Math.sign(delta) * unit)
    } else return
    event.preventDefault()
    event.stopPropagation()
    try {
      session.setControl(index, key, Math.min(item.max, Math.max(item.min, next)))
    } catch (error) {
      report(error)
    }
    paint()
  }

  // A double-click returns the control to the value Strudel plays without the call.
  function reset() {
    edit?.cancel()
    edit = undefined
    if (value() !== options.fallback) {
      try {
        session.setControl(index, key, options.fallback)
      } catch (error) {
        report(error)
      }
    }
    paint()
  }
  input.ondblclick = reset
  input.title = (input.title ? input.title + '. ' : '') + 'Double-click to reset.'

  paint()
  return { input, paint, reset, cancel() { edit?.cancel(); edit = undefined; paint() } }
}
