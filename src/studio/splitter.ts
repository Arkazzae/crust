import { scale } from './scale.ts'

export interface Resize {
  /** horizontal: the edge moves up and down. vertical: it moves left and right. */
  orientation: 'horizontal' | 'vertical'
  /** 1 when moving the edge right or down makes the size grow, -1 when it shrinks. */
  direction: 1 | -1
  /** The size on screen, in rem. */
  measure(): number
  /** The smallest and largest size, in rem, that fit this window now. */
  limits(): [number, number]
  /** The size kept before the gesture, or undefined while it follows the window. */
  stored(): number | undefined
  /** Shows a size, or the size that follows the window for undefined. */
  apply(size: number | undefined): void
  /** Keeps the size once a gesture ends. */
  commit(size: number | undefined): void
  /** How far the edge moves for each rem of size, for an edge below several rows that grow together. */
  ratio?(): number
}

const rem = () => 16 * scale()
const clamp = (size: number, [min, max]: [number, number]) => Math.round(Math.min(Math.max(min, max), Math.max(min, size)) * 8) / 8

let active: { id: number, handle: HTMLElement, cancel(): void } | undefined

// A drag sizes the panel under the pointer and keeps it on release. Escape puts the size back.
export function dragSize(event: PointerEvent, handle: HTMLElement, resize: Resize) {
  if (active || !event.isPrimary || event.button !== 0) return
  event.preventDefault()
  const vertical = resize.orientation === 'vertical'
  const from = vertical ? event.clientX : event.clientY
  const start = resize.measure()
  const original = resize.stored()
  const ratio = resize.ratio?.() ?? 1
  let size = start
  handle.setPointerCapture(event.pointerId)
  handle.classList.add('dragging')
  document.body.classList.add(vertical ? 'sizing-columns' : 'sizing-rows')
  const finish = (keep: boolean) => {
    if (active?.handle !== handle) return
    active = undefined
    handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
    handle.classList.remove('dragging')
    document.body.classList.remove('sizing-columns', 'sizing-rows')
    if (keep) resize.commit(size)
    else resize.apply(original)
  }
  active = { id: event.pointerId, handle, cancel: () => finish(false) }
  handle.onpointermove = move => {
    if (move.pointerId !== event.pointerId) return
    const moved = ((vertical ? move.clientX : move.clientY) - from) / rem() / ratio
    size = clamp(start + resize.direction * moved, resize.limits())
    resize.apply(size)
  }
  // A click that does not move keeps the stored size as it was.
  handle.onpointerup = up => { if (up.pointerId === event.pointerId) finish(size !== start) }
  handle.onpointercancel = handle.onlostpointercapture = () => finish(false)
}

/** A divider is being dragged. */
export const sizing = () => !!active

/** Ends a drag without keeping its size. */
export function cancelSize() {
  const dragging = !!active
  active?.cancel()
  return dragging
}

const steps: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }

// A focusable divider between two areas. Arrows move it a rem at a time, Shift a quarter.
// Home and End take it to its limits. Enter or a double-click returns it to the size that follows the window.
export function bindSplitter(handle: HTMLElement, label: string, resize: Resize) {
  handle.role = 'separator'
  handle.tabIndex = 0
  handle.ariaLabel = label
  handle.ariaOrientation = resize.orientation
  handle.title = `${label}. Double-click to reset.`
  handle.classList.add('splitter', resize.orientation)

  // The value is the divider's place between its two limits, from the top or the left.
  function describe() {
    const [min, max] = resize.limits()
    const part = max > min ? (resize.measure() - min) / (max - min) : 0
    handle.ariaValueNow = String(Math.round(Math.min(1, Math.max(0, resize.direction > 0 ? part : 1 - part)) * 100))
    handle.ariaValueText = resize.stored() === undefined ? 'Fits the window' : null
  }

  function set(size: number | undefined) {
    resize.apply(size)
    resize.commit(size)
    describe()
  }

  handle.ariaValueMin = '0'
  handle.ariaValueMax = '100'
  handle.onpointerdown = event => {
    handle.focus({ preventScroll: true })
    dragSize(event, handle, resize)
  }
  handle.onfocus = describe
  handle.ondblclick = () => set(undefined)
  handle.onkeydown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const limits = resize.limits()
    const step = steps[event.key]
    if (event.key === 'Escape') {
      if (!cancelSize()) return
    } else if (step) set(clamp(resize.measure() + step * resize.direction * (event.shiftKey ? 0.25 : 1), limits))
    else if (event.key === 'Home') set(limits[resize.direction > 0 ? 0 : 1])
    else if (event.key === 'End') set(limits[resize.direction > 0 ? 1 : 0])
    else if (event.key === 'Enter') set(undefined)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  return { describe }
}
