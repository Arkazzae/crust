import { cutoff } from '../devices/cutoff.ts'
import type { Session } from '../session/session.ts'
import { create } from './dom.ts'

const keySteps: Record<string, number> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5,
}

export function bindCutoff(item: HTMLElement, session: Session, index: number, original: number) {
  const dial = create('span', 'dial')
  dial.tabIndex = 0
  dial.role = 'slider'
  dial.ariaLabel = 'Prism Cutoff'
  dial.ariaOrientation = 'vertical'
  dial.title = 'Drag up or down. Hold Shift for fine control. Double-click to reset.'
  item.classList.add('editable')
  item.querySelector('dt')!.append(dial)

  const field = create('input')
  field.type = 'number'
  field.min = String(cutoff.min)
  field.max = String(cutoff.max)
  field.inputMode = 'numeric'
  field.ariaLabel = 'Cutoff in Hz'
  field.title = 'Enter a cutoff in Hz'
  field.required = true
  item.querySelector('dd')!.replaceChildren(field, ' Hz')

  function paint() {
    const value = session.cutoffAt(index)
    dial.ariaValueMin = String(Math.min(value, cutoff.min))
    dial.ariaValueMax = String(Math.max(value, cutoff.max))
    dial.ariaValueNow = String(value)
    dial.ariaValueText = value + ' Hz'
    field.value = String(value)
    item.style.setProperty('--angle', cutoff.fraction(value) * 270 + 'deg')
  }

  field.onfocus = () => field.select()
  field.onblur = () => {
    if (field.validity.valid) session.setCutoff(index, field.valueAsNumber)
    paint()
  }
  field.onkeydown = event => {
    if (event.key === 'Escape') {
      paint()
      field.blur()
    } else if (event.key === 'Enter' && field.reportValidity()) field.blur()
  }

  type Drag = { id: number, y: number, fraction: number, edit: ReturnType<Session['beginCutoff']> }
  let drag: Drag | undefined
  function end(commit = false) {
    if (!drag) return
    const { id, edit } = drag
    drag = undefined
    if (dial.hasPointerCapture(id)) dial.releasePointerCapture(id)
    item.classList.remove('dragging')
    if (commit) edit.finish()
    else edit.cancel()
  }

  dial.onpointerdown = event => {
    if (drag || !event.isPrimary || event.button !== 0) return
    event.preventDefault()
    dial.focus({ preventScroll: true })
    dial.setPointerCapture(event.pointerId)
    const edit = session.beginCutoff(index)
    drag = { id: event.pointerId, y: event.clientY, fraction: cutoff.fraction(edit.initial), edit }
    item.classList.add('dragging')
  }
  dial.onpointermove = event => {
    if (event.pointerId !== drag?.id) return
    const delta = (drag.y - event.clientY) / (event.shiftKey ? 650 : 150)
    drag.y = event.clientY
    drag.fraction = Math.min(1, Math.max(0, drag.fraction + delta))
    drag.edit.move(cutoff.fromFraction(drag.fraction))
  }
  dial.onpointerup = event => { if (drag?.id === event.pointerId) end(true) }
  dial.onpointercancel = dial.onlostpointercapture = event => {
    if (drag?.id === event.pointerId) end()
  }
  dial.onblur = () => end()
  dial.ondblclick = () => session.setCutoff(index, cutoff.fromFraction(cutoff.fraction(original)))
  dial.onkeydown = event => {
    if (event.key === 'Escape') end()
    if (drag || event.metaKey || event.ctrlKey || event.altKey) return
    const current = session.cutoffAt(index)
    const delta = keySteps[event.key]
    let next: number
    if (event.key === 'Home') next = cutoff.min
    else if (event.key === 'End') next = cutoff.max
    else if (delta) next = event.shiftKey
      ? Math.min(cutoff.max, Math.max(cutoff.min, Math.round(current) + delta))
      : cutoff.fromFraction(cutoff.fraction(current) + delta * 0.025)
    else return
    event.preventDefault()
    event.stopPropagation()
    session.setCutoff(index, next)
  }

  paint()
  return { paint, cancel: () => end() }
}
