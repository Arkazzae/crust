import { control, fraction, fromFraction, quantize, reading } from '../devices/controls.ts'
import type { Parameter } from '../project/read.ts'
import type { Session } from '../session/session.ts'
import { learnable } from './learn.ts'

const keySteps: Record<string, number> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5,
}
const resolution = 1000

export interface FaderOptions {
  session: Session
  index: number
  key: Parameter
  /** The value Strudel uses while the track has no call for this control. It can depend on the track's other calls. */
  fallback: number | (() => number)
  output?: HTMLElement
  /** The reading for the output, when it has less room than the full one. */
  brief?(text: string): string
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
  const fallback = () => typeof options.fallback === 'number' ? options.fallback : options.fallback()
  const value = () => session.controlAt(index, key) ?? fallback()
  let edit: ReturnType<Session['beginControl']> | undefined

  function paint() {
    const now = value()
    const part = fraction(item, now)
    if (!edit) input.valueAsNumber = Math.round(part * resolution)
    input.style.setProperty('--fill', part * 100 + '%')
    const text = reading(item, now)
    input.ariaValueText = text
    if (options.output) options.output.textContent = options.brief?.(text) ?? text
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
      edit ??= session.beginControl(index, key, fallback())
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
    if (value() !== fallback()) {
      try {
        session.setControl(index, key, fallback())
      } catch (error) {
        report(error)
      }
    }
    paint()
  }
  input.ondblclick = reset
  input.title = (input.title ? input.title + '. ' : '') + 'Double-click to reset.'

  learnable(input, () => input.disabled ? undefined : { index, key, name: input.ariaLabel || item.label, fallback: fallback() })
  paint()
  return { input, paint, reset, cancel() { edit?.cancel(); edit = undefined; paint() } }
}
