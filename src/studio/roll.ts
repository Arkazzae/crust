import type { Voice } from '../audio/score.ts'
import {
  carried, highest, lowest, midi, noteAt, notesIn, noteName, readGrid, resized, tokensFor, withNote, withoutNote, type Note,
} from '../project/grid.ts'
import { ticks } from '../project/read.ts'
import { mountVelocity } from './velocity.ts'
import { create, get, icon, pad, pressed } from './dom.ts'
import { scale } from './scale.ts'
import type { BarEditor } from './keys.ts'

const rows = highest - lowest + 1
// Row heights in rem: what fitting a track's range may choose, in the panel and enlarged, and what zooming may.
const fits = { small: [0.625, 1], large: [0.875, 1.25] }
const zooms = [0.625, 2]
const pitchAt = (row: number) => highest - row
const rowOf = (pitch: number) => highest - pitch
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value))
const has = (note: Note | undefined, pitch: number) => !!note?.pitches.some(name => midi(name) === pitch)

type Spot = { step: number, pitch: number }
type Edit = NonNullable<ReturnType<BarEditor['gesture']>>
type Drag = { id: number, from: Spot, last: Spot, tokens: readonly string[], levels: readonly number[], edit: Edit } & (
  // A new note: right makes it longer, up and down tunes it.
  | { kind: 'draw', length: number }
  // A note held by its body goes anywhere, and by its right edge gets longer or shorter.
  | { kind: 'move', note: Note }
  | { kind: 'size', note: Note }
  | { kind: 'erase' })

// The roll shows one bar over the whole keyboard. On the step grid every cell is also a button that writes one token.
// With a mouse or a pen it works like the piano roll of FL Studio: the left button places, moves and stretches notes,
// the right button removes them, and a new note is as long as the last one touched. Other rules stay read-only.
export function mountRoll(editor: BarEditor) {
  const { session } = editor
  const root = get('roll')
  const piano = get('piano')
  const label = get('roll-bar')
  const octave = get('roll-octave')
  const hint = get('roll-hint')
  const down = get<HTMLButtonElement>('roll-down')
  const up = get<HTMLButtonElement>('roll-up')
  const size = get<HTMLButtonElement>('roll-size')
  const velocity = mountVelocity(editor)
  let track: Voice | undefined
  let bar = -1
  let sheet = create('div', 'sheet')
  let cells: HTMLElement[][] = []
  let keys: HTMLElement[] = []
  let layer = create('div', 'notes')
  const playhead = create('i', 'playhead')
  // What the sheet was last built for. Bars of the same kind share it, so playback only repaints the notes.
  let built = ''
  // One cell is in the tab order. Arrow keys move through the rest.
  let cursor = { row: rowOf(60), step: 0 }
  // The part of a bar a new note lasts, taken from the last note placed, stretched or clicked. At first, one step.
  let length = 0
  let drag: Drag | undefined
  let pointer = ''
  // A right-button drag has just removed notes, so its press opens no menu.
  let erased = false
  let over: HTMLElement | undefined
  // The height a row was zoomed to. Until then rows fit the range of the track.
  let zoomed: number | undefined

  // A rule has no steps of its own, so its cells follow the ruler.
  const steps = () => track?.grid?.[bar]?.steps.length ?? ticks
  const visible = () => !root.hidden
  const events = () => track!.events.filter(event => event.start >= bar && event.start < bar + 1)
  const newLength = () => Math.max(1, Math.round(length * steps()))
  const remember = (count: number) => { length = count / steps() }

  /** The notes on show: what a gesture has made of them, or for a rule the events Strudel plays. */
  function blocks() {
    if (!track!.grid) {
      return events().map(event => ({
        pitch: midi(event.note), start: event.start - bar, length: Math.min(event.duration, bar + 1 - event.start),
        level: event.velocity, taken: !!event.taken,
      }))
    }
    const levels = editor.levels(bar)
    const written = track!.grid[bar].steps
    return notesIn(editor.notes(bar)).flatMap(note => note.pitches.map(name => ({
      pitch: midi(name), start: note.step / steps(), length: note.length / steps(), level: levels[note.step], taken: !!written[note.step].taken,
    })))
  }

  // Scrolling
  const rowHeight = () => sheet.offsetHeight / rows
  /** Names the octave on show, and says how many notes of the bar the view leaves out. */
  function describeView() {
    const top = piano.scrollTop
    const bottom = top + piano.clientHeight
    // The lowest C in view, the way the keys name octaves.
    const lowestRow = clamp(Math.floor(bottom / (rowHeight() || 1)) - 1, rows - 1)
    const low = Math.ceil(pitchAt(lowestRow) / 12) * 12
    octave.textContent = noteName(Math.min(highest, low)).toUpperCase()
    down.disabled = bottom >= sheet.offsetHeight - 1
    up.disabled = top <= 1
    const height = rowHeight()
    const outside = !height ? 0 : blocks().filter(({ pitch }) => {
      const middle = (rowOf(pitch) + 0.5) * height
      return middle < top || middle > bottom
    }).length
    const out = outside ? `${outside} ${outside === 1 ? 'note' : 'notes'} out of view · ` : ''
    hint.textContent = out + (track!.grid ? 'Click to place · Drag to move, or its end to stretch · Right-click to remove' : reason())
  }

  const studio = get('studio')
  const large = () => studio.classList.contains('roll-large')

  /** As many rows as the track needs, if they stay readable. */
  function fitRows() {
    const pitches = track!.events.map(event => midi(event.note))
    const [least, most] = fits[large() ? 'large' : 'small']
    const needed = pitches.length ? Math.max(...pitches) - Math.min(...pitches) + 3 : 13
    const view = piano.clientHeight / (16 * scale())
    piano.style.setProperty('--line', (zoomed ?? Math.max(least, Math.min(most, view / needed))).toFixed(3) + 'rem')
  }

  // Control or ⌘ with the wheel, or a pinch on a trackpad, makes the rows taller or shorter around the pointer.
  piano.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const box = piano.getBoundingClientRect()
    const at = event.clientY - box.top
    const row = (piano.scrollTop + at) / rowHeight()
    const now = rowHeight() / (16 * scale())
    zoomed = Math.max(zooms[0], Math.min(zooms[1], now * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) / 200)))
    fitRows()
    piano.scrollTop = row * rowHeight() - at
    describeView()
  }, { passive: false })

  /** Bring the notes of the bar into view. A view that already shows them stays where it is. */
  function reveal(center: boolean) {
    const height = rowHeight()
    if (!height) return describeView()
    const inBar = blocks().map(block => block.pitch)
    const all = inBar.length ? inBar : center ? track!.events.map(event => midi(event.note)) : []
    if (!all.length) {
      if (center) piano.scrollTop = (rowOf(60) + 0.5) * height - piano.clientHeight / 2
      return describeView()
    }
    const top = rowOf(Math.max(...all)) * height
    const bottom = (rowOf(Math.min(...all)) + 1) * height
    const view = piano.clientHeight
    const at = piano.scrollTop
    if (center) piano.scrollTop = (top + bottom - view) / 2
    else if (bottom - top > view) {
      // More than fits: move only when nothing is on show.
      if (!all.some(pitch => rowOf(pitch) * height >= at && (rowOf(pitch) + 1) * height <= at + view)) piano.scrollTop = top - height
    } else if (top < at) piano.scrollTop = top - height
    else if (bottom > at + view) piano.scrollTop = bottom - view + height
    describeView()
  }

  // Edits. Each takes the steps of the bar and returns new ones.
  /** A new note at a step, with every pitch that already starts there. It ends a longer note it lands in. */
  function placed(tokens: readonly string[], { step, pitch }: Spot, count: number) {
    const own = noteAt(tokens, step)
    const name = noteName(pitch)
    const pitches = own?.step !== step ? [name] : has(own, pitch) ? own.pitches : [...own.pitches, name]
    const notes: Note[] = notesIn(tokens).filter(note => note.step !== step)
      .map(note => note.step === own?.step ? { ...note, length: step - note.step } : note)
    return tokensFor([...notes, { step, length: count, pitches }], tokens.length)
  }

  function removed(tokens: readonly string[], { step, pitch }: Spot) {
    const own = noteAt(tokens, step)
    if (!own || !has(own, pitch)) return
    const pitches = own.pitches.filter(name => midi(name) !== pitch)
    return pitches.length ? withNote(tokens, { ...own, pitches }) : withoutNote(tokens, own.step)
  }

  // A key press or a tap places a pitch or takes it away.
  function toggle(spot: Spot) {
    const tokens = editor.begin(bar)
    const own = noteAt(tokens, spot.step)
    const without = removed(tokens, spot)
    editor.edit(without ?? placed(tokens, spot, own?.step === spot.step ? own.length : newLength()))
    if (!without) editor.hear(spot.pitch, 1)
  }

  // Pointers
  /** The place under the pointer, and how far across its step it is. */
  function locate(event: PointerEvent | MouseEvent) {
    const box = sheet.getBoundingClientRect()
    const first = cells[0]?.[0]?.getBoundingClientRect() ?? box
    const x = (event.clientX - first.left) / (box.right - first.left) * steps()
    const row = clamp(Math.floor((event.clientY - box.top) / box.height * rows), rows - 1)
    return { step: clamp(Math.floor(x), steps() - 1), pitch: pitchAt(row), x, width: (box.right - first.left) / steps(), keys: x < 0 }
  }

  /** The note under a place, and whether the place is the edge that stretches it. */
  function under({ step, pitch, x, width }: ReturnType<typeof locate>) {
    const note = noteAt(editor.notes(bar), step)
    if (!note || !has(note, pitch)) return
    const left = (note.step + note.length - x) * width
    return { note, edge: left <= Math.min(10, width * 0.4) }
  }

  function start(event: PointerEvent, spot: ReturnType<typeof locate>, kind: Drag['kind'], note?: Note) {
    const edit = editor.gesture(bar)
    if (!edit) return
    const from = { step: spot.step, pitch: spot.pitch }
    const levels = [...editor.levels(bar)]
    drag = { id: event.pointerId, from, last: from, tokens: edit.initial, levels, edit, kind, note, length: newLength() } as Drag
    piano.setPointerCapture(event.pointerId)
    piano.dataset.drag = kind
  }

  function follow(spot: Spot, copy: boolean) {
    const active = drag!
    const { edit, tokens, levels, from, last } = active
    if (active.kind === 'erase') {
      const next = removed(editor.notes(bar), spot)
      if (next) edit.move(next)
    } else if (active.kind === 'draw') {
      // The first move past its step sets the length by hand.
      if (spot.step !== last.step) active.length = Math.max(1, spot.step - from.step + 1)
      const own = noteAt(tokens, from.step)
      const joins = own?.step === from.step && spot.step === from.step && last.step === from.step
      edit.move(placed(tokens, { step: from.step, pitch: spot.pitch }, joins ? own.length : active.length))
      if (spot.pitch !== last.pitch) editor.hear(spot.pitch, 1)
    } else if (active.kind === 'size') {
      const { note } = active
      const count = Math.max(1, note.length + spot.step - from.step)
      edit.move(withNote(tokens, { ...note, length: count }))
    } else {
      const { note } = active
      const to = {
        step: clamp(note.step + spot.step - from.step, tokens.length - 1),
        pitch: Math.max(lowest, Math.min(highest, spot.pitch)),
      }
      const next = carried(tokens, levels, { step: note.step, pitch: from.pitch }, to, copy)
      if (next) edit.move(next.tokens, next.values)
      else if (to.step === note.step && to.pitch === from.pitch) edit.move(tokens)
      if (next && spot.pitch !== last.pitch) editor.hear(to.pitch, levels[note.step])
    }
    active.last = { step: spot.step, pitch: spot.pitch }
    paint()
  }

  function endDrag(commit: boolean) {
    const active = drag
    if (!active) return
    drag = undefined
    delete piano.dataset.drag
    if (piano.hasPointerCapture(active.id)) piano.releasePointerCapture(active.id)
    if (commit) {
      // The note this left behind sets the length of the next one.
      const own = active.kind === 'erase' ? undefined : noteAt(editor.notes(bar), active.kind === 'draw' ? active.from.step
        : active.kind === 'size' ? active.note.step : clamp(active.note.step + active.last.step - active.from.step, steps() - 1))
      if (own) remember(own.length)
      active.edit.finish()
    } else active.edit.cancel()
    paint()
  }

  function attempt(change: () => void) {
    try {
      change()
    } catch {
      // A place that cannot take the note, such as a full chord, keeps the last one that could.
    }
  }

  function hover(spot?: ReturnType<typeof locate>) {
    const found = spot && !spot.keys && track?.grid ? under(spot) : undefined
    const kind = found ? found.edge ? 'edge' : 'note' : ''
    if ((piano.dataset.over ?? '') !== kind) piano.dataset.over = kind
    const key = spot && keys[rowOf(spot.pitch)]
    if (key === over) return
    over?.classList.remove('over')
    key?.classList.add('over')
    over = key
  }

  piano.addEventListener('pointerdown', event => {
    pointer = event.pointerType
    erased = false
    if (drag || !event.isPrimary || !track || !sheet.contains(event.target as Node)) return
    const spot = locate(event)
    if (spot.keys) {
      if (event.button === 0) editor.hear(spot.pitch, 1, true)
      return
    }
    // Touch scrolls, and a tap switches a cell. Control with a click is a right-click on a Mac.
    if (!track.grid || event.pointerType === 'touch' || (event.button === 0 && event.ctrlKey)) return
    const found = under(spot)
    if (event.button === 2 && found) {
      erased = true
      start(event, spot, 'erase')
      if (drag) follow(spot, false)
    } else if (event.button === 0 && found) {
      remember(found.note.length)
      editor.hear(spot.pitch, editor.levels(bar)[found.note.step])
      start(event, spot, found.edge ? 'size' : 'move', found.note)
    } else if (event.button === 0) {
      start(event, spot, 'draw')
      if (drag) attempt(() => follow(spot, false))
      editor.hear(spot.pitch, 1)
    }
    focusCell({ row: rowOf(spot.pitch), step: spot.step }, false)
  })
  piano.addEventListener('pointermove', event => {
    const spot = locate(event)
    if (!drag) return hover(event.pointerType === 'touch' ? undefined : spot)
    if (drag.id !== event.pointerId) return
    // Near the top or the bottom the sheet moves on under the note.
    const view = piano.getBoundingClientRect()
    if (event.clientY < view.top + 6) piano.scrollTop -= rowHeight()
    else if (event.clientY > view.bottom - 6) piano.scrollTop += rowHeight()
    if (spot.step !== drag.last.step || spot.pitch !== drag.last.pitch) attempt(() => follow(spot, event.shiftKey))
    hover(spot)
  })
  piano.addEventListener('pointerup', event => {
    if (drag?.id === event.pointerId) endDrag(true)
  })
  const cancel = (event: PointerEvent) => {
    if (drag?.id === event.pointerId) endDrag(false)
  }
  piano.addEventListener('pointercancel', cancel)
  piano.addEventListener('lostpointercapture', cancel)
  piano.addEventListener('pointerleave', () => { if (!drag) hover() })
  // A mouse has already done its work when the click comes. Keys, taps and assistive tools click the cell.
  piano.addEventListener('click', event => {
    const at = place(event.target)
    if (at && track?.grid && (event.detail === 0 || pointer === 'touch')) toggle({ step: at.step, pitch: pitchAt(at.row) })
  })
  // The right button removes a note. On an empty place it opens the menu of the bar.
  piano.addEventListener('contextmenu', event => {
    const spot = locate(event)
    const found = !erased && !spot.keys && track?.grid && pointer !== 'touch' && (event.clientX || event.clientY) ? under(spot) : undefined
    if (!erased && !found) return
    event.preventDefault()
    event.stopPropagation()
    const next = found && removed(editor.begin(bar), spot)
    if (next) editor.edit(next)
  })
  piano.addEventListener('scroll', () => { if (track) describeView() }, { passive: true })

  // Keys
  function place(target: EventTarget | null) {
    const cell = target instanceof HTMLElement ? target.closest<HTMLElement>('.cell') : null
    return cell ? { row: Number(cell.dataset.row), step: Number(cell.dataset.step) } : undefined
  }

  function focusCell(to: { row: number, step: number }, focus = true) {
    cells[cursor.row][cursor.step].tabIndex = -1
    cursor = { row: clamp(to.row, rows - 1), step: clamp(to.step, steps() - 1) }
    const next = cells[cursor.row][cursor.step]
    next.tabIndex = 0
    if (focus) next.focus()
  }

  piano.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      event.stopPropagation()
      return endDrag(false)
    }
    const at = place(event.target)
    if (!at || !track?.grid || drag || event.metaKey || event.ctrlKey) return
    const { row, step } = at
    const spot = { step, pitch: pitchAt(row) }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      const next = removed(editor.begin(bar), spot)
      if (next) editor.edit(next)
      return
    }
    const delta = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as const)[event.key as 'ArrowUp']
    if (!delta) return
    event.preventDefault()
    if (event.altKey) {
      // Alt moves the note at this cell a step or a semitone, and the focus goes with it.
      const edit = editor.gesture(bar)
      const note = edit && noteAt(edit.initial, step)
      const to = note && { step: note.step + delta[1], pitch: spot.pitch - delta[0] }
      const inside = to && to.step >= 0 && to.step < steps() && to.pitch >= lowest && to.pitch <= highest
      const next = inside && has(note, spot.pitch)
        ? carried(edit!.initial, editor.levels(bar), { step: note.step, pitch: spot.pitch }, to) : undefined
      if (!next) return edit?.cancel()
      edit!.move(next.tokens, next.values)
      edit!.finish()
      editor.hear(to!.pitch, next.values[to!.step])
      return focusCell({ row: row + delta[0], step: step + delta[1] })
    }
    if (event.shiftKey && delta[1]) {
      // Shift with ← or → shortens or lengthens the note at this step.
      const tokens = editor.begin(bar)
      const note = noteAt(tokens, step)
      const next = note && resized(tokens, note, delta[1])
      if (next) {
        remember(noteAt(next, note.step)!.length)
        editor.edit(next)
      }
      return
    }
    focusCell({ row: row + delta[0], step: step + delta[1] })
  })

  function build() {
    const focused = piano.contains(document.activeElement)
    const editable = !!track!.grid
    built = `${editable} ${steps()}`
    sheet = create('div', 'sheet')
    sheet.style.setProperty('--steps', String(steps()))
    sheet.style.setProperty('--rows', String(rows))
    cells = []
    keys = []
    over = undefined
    const quarter = steps() / 4
    for (let row = 0; row < rows; row++) {
      const pitch = pitchAt(row)
      const name = noteName(pitch).toUpperCase()
      const sharp = name.includes('#')
      const key = create('span', 'pitch' + (sharp ? ' sharp' : '') + (pitch % 12 ? '' : ' octave'), name)
      const line = Array.from({ length: steps() }, (_, step) => {
        const cell = create(editable ? 'button' : 'span', 'cell' + (sharp ? ' sharp' : '') + (step % quarter ? '' : ' beat'))
        if (editable) {
          cell.tabIndex = -1
          pressed(cell, false)
          cell.setAttribute('aria-label', `${name}, step ${step + 1}`)
          cell.dataset.row = String(row)
          cell.dataset.step = String(step)
        }
        return cell
      })
      keys.push(key)
      cells.push(line)
      sheet.append(key, ...line)
    }
    layer = create('div', 'notes')
    layer.setAttribute('aria-hidden', 'true')
    layer.append(playhead)
    sheet.append(layer)
    const top = piano.scrollTop
    piano.replaceChildren(sheet)
    piano.scrollTop = top
    if (editable) {
      cursor = { row: cursor.row, step: Math.min(cursor.step, steps() - 1) }
      cells[cursor.row][cursor.step].tabIndex = 0
      if (focused) cells[cursor.row][cursor.step].focus({ preventScroll: true })
    }
  }

  function paint() {
    if (!track) return
    piano.setAttribute('aria-label', `${track.name}, bar ${bar + 1}`)
    layer.replaceChildren(playhead, ...blocks().map(item => {
      const block = create('i', '', noteName(item.pitch).toUpperCase())
      block.classList.toggle('taken', item.taken)
      block.style.left = item.start * 100 + '%'
      block.style.width = item.length * 100 + '%'
      block.style.top = rowOf(item.pitch) * 100 / rows + '%'
      block.style.height = 100 / rows + '%'
      block.style.setProperty('--velocity', String(item.level))
      return block
    }))
    if (track.grid) paintCells()
    label.textContent = 'Bar ' + pad(bar + 1)
    root.classList.toggle('rule', !track.grid)
    velocity.render(track, bar)
  }

  // Only cells that hold a note are marked, so a repaint touches the ones that change.
  let marked: HTMLElement[] = []
  function paintCells() {
    for (const cell of marked) {
      pressed(cell, false)
      cell.classList.remove('held')
    }
    marked = []
    for (const note of notesIn(editor.notes(bar))) for (const name of note.pitches) {
      const line = cells[rowOf(midi(name))]
      for (let step = note.step; step < note.step + note.length; step++) {
        const cell = line?.[step]
        if (!cell) continue
        if (step === note.step) pressed(cell, true)
        else cell.classList.add('held')
        marked.push(cell)
      }
    }
  }

  // A track whose notes fit the grid but whose velocities do not is a rule too. Say which part to fix.
  function reason() {
    const { velocity: levels, ...notes } = track!
    return levels && readGrid(notes) && !readGrid(track!)
      ? 'Velocity steps do not match the notes' : 'Rule outside the step grid'
  }

  function refresh(center: boolean) {
    if (built !== `${!!track!.grid} ${steps()}`) {
      marked = []
      build()
    }
    paint()
    if (center) fitRows()
    if (drag) describeView()
    else reveal(center)
  }

  // Enlarged, the roll takes the place of the arrangement and the keys until it is made smaller or another panel opens.
  function enlarge(on: boolean) {
    studio.classList.toggle('roll-large', on)
    pressed(size, on)
    size.ariaLabel = on ? 'Make the piano roll smaller' : 'Enlarge the piano roll'
    size.title = on ? 'Back to the arrangement (Esc)' : 'Fill the Studio with the piano roll'
    size.replaceChildren(icon(on ? 'shrink' : 'enlarge'), create('span', '', on ? 'Smaller' : 'Enlarge'))
    if (!track || !visible()) return
    fitRows()
    reveal(true)
  }
  size.onclick = () => enlarge(!large())
  enlarge(false)

  const page = (delta: number) => piano.scrollBy({ top: delta * 12 * rowHeight() })
  down.onclick = () => page(1)
  up.onclick = () => page(-1)
  const bars = () => session.project.length
  get('roll-back').onclick = () => editor.focus((bar + bars() - 1) % bars())
  get('roll-next').onclick = () => editor.focus((bar + 1) % bars())
  get('roll-code').onclick = () => editor.code()

  return {
    show(next: Voice, at: number) {
      const other = next.id !== track?.id
      if (drag && (other || at !== bar)) endDrag(false)
      track = next
      bar = at
      if (visible()) refresh(other)
    },
    // Draw after the panel opens. While hidden it skips work on every bar change.
    open() {
      if (track) refresh(true)
    },
    /** Escape drops a note that is being dragged, then gives the Studio back to the arrangement. False if neither applied. */
    escape() {
      if (drag) {
        endDrag(false)
        return true
      }
      if (!visible() || !large()) return false
      enlarge(false)
      size.focus()
      return true
    },
    cancel: () => endDrag(false),
    render(position: number) {
      const here = Math.floor(position) === bar
      playhead.hidden = !here
      if (here) playhead.style.left = (position - bar) * 100 + '%'
    },
  }
}
