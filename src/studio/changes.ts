import type { Device } from '../devices/devices.ts'
import type { Stretch } from '../devices/stretches.ts'
import { create, icon, pressed } from './dom.ts'
import { offPreset, presetOptions } from './preset-menu.ts'

export interface ChangesActions {
  /** Show a bar, as a click on its clip does. */
  choose(bar: number): void
  /** Give the device a preset, or Off, from a bar to the end of the stretch it is in. */
  start(name: string, bar: number): void
  /** Move the start of a stretch to another bar. */
  move(from: number, to: number): void
  /** Take a stretch out. The one before it goes on, or the one after it for the first. */
  remove(stretch: Stretch): void
}

export interface ChangesView {
  item: Device
  length: number
  /** The bar on show, counted from 0. */
  bar: number
  stretches: readonly Stretch[]
  /** The preset a stretch plays, Off or Custom. */
  names: readonly string[]
  /** Why no change can start, such as a sampled instrument, which plays the whole song. */
  locked?: string
}

const bars = ({ from, to }: Stretch) => to - from > 1 ? `Bars ${from + 1}–${to}` : `Bar ${to}`

/** The song as a strip of bars under a device's graph, with the preset each stretch of it plays. */
export function mountChanges(root: HTMLElement, actions: ChangesActions) {
  const song = create('div', 'song')
  const marker = create('span', 'marker')
  const add = create('label', 'start-change')
  const text = create('span')
  const menu = create('select')
  add.append(icon('plus'), create('span', 'long', 'From'), text, menu)
  const remove = create('button', 'end-change')
  remove.append(icon('trash'))
  root.append(song, add, remove)
  let view: ChangesView | undefined
  let shape = ''
  let sounding = -1
  let segments: HTMLButtonElement[] = []
  let edges: HTMLElement[] = []

  const current = () => view!.stretches.find(({ from, to }) => view!.bar >= from && view!.bar < to)!
  /** Where a new stretch starts: the bar on show, or halfway through when that is where the stretch starts anyway. */
  function split() {
    const { from, to } = current()
    return view!.bar > from ? view!.bar : from + Math.ceil((to - from) / 2)
  }

  function barAt(x: number) {
    const box = song.getBoundingClientRect()
    return (x - box.left) / box.width * view!.length
  }

  menu.onchange = () => {
    const name = menu.value
    menu.value = ''
    actions.start(name, split())
  }
  remove.onclick = () => actions.remove(current())

  // An edge moves between the stretches beside it, and each keeps at least one bar.
  function bindEdge(edge: HTMLElement, i: number) {
    let drag: { id: number, to: number } | undefined
    const limit = (bar: number) => Math.max(view!.stretches[i].from + 1, Math.min(view!.stretches[i + 1].to - 1, bar))
    const end = (keep: boolean) => {
      if (!drag) return
      const { id, to } = drag
      drag = undefined
      edge.classList.remove('dragging')
      if (edge.hasPointerCapture(id)) edge.releasePointerCapture(id)
      const { from } = view!.stretches[i + 1]
      if (keep && to !== from) actions.move(from, to)
      else place()
    }
    edge.onpointerdown = event => {
      if (drag || !event.isPrimary || event.button !== 0) return
      event.preventDefault()
      edge.focus({ preventScroll: true })
      edge.setPointerCapture(event.pointerId)
      edge.classList.add('dragging')
      drag = { id: event.pointerId, to: view!.stretches[i + 1].from }
    }
    edge.onpointermove = event => {
      if (event.pointerId !== drag?.id) return
      drag.to = limit(Math.round(barAt(event.clientX)))
      place(i, drag.to)
    }
    edge.onpointerup = event => { if (event.pointerId === drag?.id) end(true) }
    edge.onpointercancel = edge.onlostpointercapture = () => end(false)
    edge.onblur = () => end(false)
    edge.onkeydown = event => {
      if (event.key === 'Escape') return end(false)
      if (drag || event.metaKey || event.ctrlKey || event.altKey) return
      const { from } = view!.stretches[i + 1]
      const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, Home: 0, End: view!.length }[event.key]
      if (to === undefined) return
      event.preventDefault()
      event.stopPropagation()
      if (limit(to) !== from) actions.move(from, limit(to))
    }
  }

  function build() {
    const { stretches } = view!
    const held = edges.indexOf(document.activeElement as HTMLElement)
    segments = stretches.map(() => {
      const segment = create('button', 'stretch')
      segment.onclick = event => {
        const { from, to } = view!.stretches[segments.indexOf(segment)]
        // A press with the keyboard has no place, so it shows the first bar.
        actions.choose(event.detail ? Math.max(from, Math.min(to - 1, Math.floor(barAt(event.clientX)))) : from)
      }
      return segment
    })
    edges = stretches.slice(1).map((_, i) => {
      const edge = create('span', 'edge')
      edge.role = 'slider'
      edge.tabIndex = 0
      edge.title = 'Drag to another bar'
      bindEdge(edge, i)
      return edge
    })
    song.replaceChildren(marker, ...segments, ...edges)
    edges[held]?.focus({ preventScroll: true })
  }

  /** Lay the stretches out, with one edge where a drag has it. */
  function place(moved?: number, at?: number) {
    const { stretches, length } = view!
    const start = (i: number) => i - 1 === moved ? at! : stretches[i]?.from ?? length
    segments.forEach((segment, i) => {
      segment.style.left = start(i) / length * 100 + '%'
      segment.style.width = (start(i + 1) - start(i)) / length * 100 + '%'
      segment.style.setProperty('--count', String(start(i + 1) - start(i)))
    })
    edges.forEach((edge, i) => {
      edge.style.left = start(i + 1) / length * 100 + '%'
      edge.ariaValueNow = String(start(i + 1) + 1)
      edge.ariaValueText = `Bar ${start(i + 1) + 1}`
    })
  }

  return {
    show(next: ChangesView | undefined) {
      root.hidden = !next
      if (!next) return
      view = next
      const { item, length, bar, stretches, names, locked } = next
      const key = [item.id, stretches.length].join()
      if (key !== shape) {
        shape = key
        sounding = -1
        build()
      }
      root.ariaLabel = `${item.name} presets along the song`
      song.style.setProperty('--bars', String(length))
      marker.style.left = bar / length * 100 + '%'
      marker.style.width = 100 / length + '%'
      const here = current()
      segments.forEach((segment, i) => {
        segment.textContent = names[i]
        segment.ariaLabel = `${bars(stretches[i])}, ${names[i]}`
        segment.title = segment.ariaLabel
        segment.classList.toggle('silent', names[i] === offPreset.label)
        pressed(segment, stretches[i] === here)
      })
      edges.forEach((edge, i) => {
        edge.ariaLabel = `${names[i + 1]} starts`
        edge.ariaValueMin = String(stretches[i].from + 2)
        edge.ariaValueMax = String(stretches[i + 1].to)
      })
      place()
      const at = split()
      presetOptions(menu, item, 'start')
      menu.value = ''
      // A stretch of one bar has no second bar to start from.
      menu.disabled = !!locked || here.to - here.from < 2
      text.textContent = `bar ${at + 1}`
      add.classList.toggle('disabled', menu.disabled)
      add.title = locked ?? (menu.disabled ? 'This stretch is one bar long. Choose another bar.' : `Choose another sound from bar ${at + 1} on`)
      menu.ariaLabel = `Change ${item.name} from bar ${at + 1}`
      remove.hidden = stretches.length < 2
      remove.ariaLabel = remove.title = `Remove the change in ${bars(here).toLowerCase()}`
    },
    /** Light the stretch that sounds. */
    play(bar: number) {
      const at = view ? view.stretches.findIndex(({ from, to }) => bar >= from && bar < to) : -1
      if (at === sounding) return
      sounding = at
      segments.forEach((segment, i) => segment.classList.toggle('sounding', i === at && segments.length > 1))
    },
  }
}
