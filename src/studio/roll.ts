import type { Voice } from '../audio/score.ts'
import { highest, lowest, midi, noteAt, notesIn, noteName, readGrid, resized, tokensFor, withNote, withoutNote, type Note } from '../project/grid.ts'
import { ticks } from '../project/read.ts'
import { mountVelocity } from './velocity.ts'
import { create, get, pad, pressed } from './dom.ts'
import type { Session } from '../session/session.ts'
import type { BarEditor } from './keys.ts'

const minRows = 13
const maxRows = 25

// The roll shows Strudel's events for one bar. On the step grid, every cell is
// also a button that writes one token. Other rules stay visible and read-only.
export function mountRoll(editor: BarEditor) {
  const { session } = editor
  const root = get('roll')
  const piano = get('piano')
  const label = get('roll-bar')
  const octave = get('roll-octave')
  const hint = get('roll-hint')
  const down = get<HTMLButtonElement>('roll-down')
  const up = get<HTMLButtonElement>('roll-up')
  const velocity = mountVelocity(editor)
  let track: Voice | undefined
  let bar = -1
  let base = 60
  let rows = minRows
  let cells: HTMLButtonElement[][] = []
  let layer = create('div', 'notes')
  const playhead = create('i', 'playhead')
  // One cell is in the tab order. Arrow keys move through the rest.
  let cursor = { row: 0, step: 0 }
  // A drag to the right from a cell sets the length of the note that starts there.
  let drag: { id: number, step: number, pitch: number, to: number, edit?: ReturnType<Session['beginNotes']> } | undefined
  let swallow = false

  const index = () => session.selected
  // A rule has no steps of its own, so its cells follow the ruler.
  const steps = () => track?.grid?.[bar]?.steps.length ?? ticks
  const visible = () => !root.hidden
  const events = () => track!.events.filter(event => event.start >= bar && event.start < bar + 1)

  function fit() {
    const pitches = events().map(event => midi(event.note))
    const all = track!.events.map(event => midi(event.note))
    const low = pitches.length ? Math.min(...pitches) : all.length ? Math.min(...all) : 60
    const high = pitches.length ? Math.max(...pitches) : low
    base = high - (low - low % 12) < maxRows ? low - low % 12 : low
    rows = Math.max(minRows, Math.min(maxRows, high - base + 1))
    base = Math.max(lowest, Math.min(highest - rows + 1, base))
  }

  const inView = (pitch: number) => pitch >= base && pitch < base + rows

  // A take can go beyond the rows on show. The bar's own range may be wider than the roll, so this can change nothing.
  function refit() {
    const before = [base, rows]
    fit()
    return base !== before[0] || rows !== before[1]
  }

  // A click places a pitch or takes it away. On the first step of a note it adds a chord tone.
  // Inside a longer note it ends that note and starts a new one.
  function toggle(step: number, pitch: number) {
    const tokens = editor.begin(bar)
    const own = noteAt(tokens, step)
    const name = noteName(pitch)
    if (own?.pitches.some(note => midi(note) === pitch)) {
      const left = own.pitches.filter(note => midi(note) !== pitch)
      editor.edit(left.length ? withNote(tokens, { ...own, pitches: left }) : withoutNote(tokens, own.step))
    } else if (own?.step === step) editor.edit(withNote(tokens, { ...own, pitches: [...own.pitches, name] }))
    else editor.edit(stretch(tokens, step, pitch, 1))
  }

  // The note at a step with a pitch and a length, cutting a note that covers the step.
  function stretch(tokens: readonly string[], step: number, pitch: number, length: number) {
    const own = noteAt(tokens, step)
    const name = noteName(pitch)
    const pitches = own?.step === step ? own.pitches.some(note => midi(note) === pitch) ? own.pitches : [...own.pitches, name] : [name]
    const notes: Note[] = notesIn(tokens).filter(note => note.step !== step)
      .map(note => note.step === own?.step ? { ...note, length: step - note.step } : note)
    return tokensFor([...notes, { step, length, pitches }], tokens.length)
  }

  function stepAt(x: number) {
    const first = cells[0][0].getBoundingClientRect()
    return Math.max(0, Math.min(steps() - 1, Math.floor((x - first.left) / first.width)))
  }

  function endDrag(commit: boolean) {
    const active = drag
    if (!active) return
    drag = undefined
    if (commit) active.edit?.finish()
    else active.edit?.cancel()
    paint()
  }

  function move(row: number, step: number) {
    const target = { row: Math.max(0, Math.min(rows - 1, row)), step: Math.max(0, Math.min(steps() - 1, step)) }
    cells[cursor.row][cursor.step].tabIndex = -1
    cursor = target
    const next = cells[target.row][target.step]
    next.tabIndex = 0
    next.focus()
  }

  function build() {
    const focused = piano.contains(document.activeElement)
    const editable = !!track!.grid
    piano.replaceChildren()
    piano.style.setProperty('--rows', String(rows))
    piano.style.setProperty('--steps', String(steps()))
    piano.setAttribute('aria-label', `${track!.name}, bar ${bar + 1}`)
    cells = []
    for (let row = 0; row < rows; row++) {
      const pitch = base + rows - 1 - row
      const name = noteName(pitch)
      const sharp = name.includes('#')
      piano.append(create('span', 'pitch' + (sharp ? ' sharp' : '') + (pitch % 12 ? '' : ' octave'), name.toUpperCase()))
      const line: HTMLButtonElement[] = []
      for (let step = 0; step < steps(); step++) {
        const cell = create(editable ? 'button' : 'span', 'cell') as HTMLButtonElement
        cell.classList.toggle('sharp', sharp)
        cell.classList.toggle('beat', step % (steps() / 4) === 0)
        if (editable) {
          cell.tabIndex = -1
          cell.setAttribute('aria-label', `${name.toUpperCase()}, step ${step + 1}`)
          cell.onclick = () => {
            if (swallow) swallow = false
            else toggle(step, pitch)
          }
          cell.onpointerdown = event => {
            if (drag || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return
            swallow = false
            editor.begin(bar)
            drag = { id: event.pointerId, step, pitch, to: step }
            cell.setPointerCapture(event.pointerId)
          }
          cell.onpointermove = event => {
            const active = drag
            if (active?.id !== event.pointerId) return
            const to = stepAt(event.clientX)
            if (to === active.to || (to <= active.step && !active.edit)) return
            active.to = to
            editor.engage()
            active.edit ??= session.beginNotes(index(), bar)
            swallow = true
            active.edit.move(stretch(active.edit.initial, active.step, active.pitch, Math.max(1, to - active.step + 1)))
            paint()
          }
          cell.onpointerup = event => {
            if (drag?.id === event.pointerId) endDrag(true)
          }
          cell.onpointercancel = cell.onlostpointercapture = event => {
            if (drag?.id === event.pointerId) endDrag(false)
          }
          cell.onkeydown = event => {
            if (event.key === 'Escape' && drag) return endDrag(false)
            const delta = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as const)[
              event.key as 'ArrowUp']
            if (!delta || event.altKey || event.metaKey || event.ctrlKey || drag) return
            event.preventDefault()
            if (event.shiftKey && delta[1]) {
              // Shift with ← or → shortens or lengthens the note at this step.
              const tokens = editor.begin(bar)
              const note = noteAt(tokens, step)
              const next = note && resized(tokens, note, delta[1])
              if (next) editor.edit(next)
              return
            }
            move(row + delta[0], step + delta[1])
          }
          line.push(cell)
        }
        piano.append(cell)
      }
      if (editable) cells.push(line)
    }
    layer = create('div', 'notes')
    layer.setAttribute('aria-hidden', 'true')
    layer.append(playhead)
    piano.append(layer)
    if (editable) {
      cursor = { row: Math.min(cursor.row, rows - 1), step: cursor.step }
      cells[cursor.row][cursor.step].tabIndex = 0
      if (focused) cells[cursor.row][cursor.step].focus({ preventScroll: true })
    }
    paint()
  }

  function paint() {
    if (!track) return
    const pitches = events().map(event => midi(event.note))
    const outside = pitches.filter(pitch => !inView(pitch)).length
    layer.replaceChildren(playhead, ...events().map((event, i) => {
      const block = create('i')
      const row = base + rows - 1 - pitches[i]
      block.classList.toggle('taken', !!event.taken)
      block.hidden = row < 0 || row >= rows
      block.style.left = (event.start - bar) * 100 + '%'
      block.style.width = Math.min(event.duration, bar + 1 - event.start) * 100 + '%'
      block.style.top = row * 100 / rows + '%'
      block.style.height = 100 / rows + '%'
      block.style.setProperty('--velocity', String(event.velocity))
      return block
    }))
    if (track.grid) {
      const notes = notesIn(editor.notes(bar))
      cells.forEach((line, row) => line.forEach((cell, step) => {
        const pitch = base + rows - 1 - row
        const note = notes.find(item => step >= item.step && step < item.step + item.length
          && item.pitches.some(name => midi(name) === pitch))
        pressed(cell, note?.step === step)
        cell.classList.toggle('held', !!note && note.step !== step)
      }))
    }
    label.textContent = 'Bar ' + pad(bar + 1)
    octave.textContent = noteName(base).toUpperCase()
    down.disabled = base - 12 < lowest
    up.disabled = base + 12 + rows - 1 > highest
    const out = outside ? ` · ${outside} ${outside === 1 ? 'note' : 'notes'} out of view` : ''
    hint.textContent = (track.grid ? 'Click to place or remove a note · Drag right to hold it' : reason()) + out
    root.classList.toggle('rule', !track.grid)
    velocity.render(track, bar)
  }

  // A track whose notes fit the grid but whose velocities do not is a rule too. Say which part to fix.
  function reason() {
    const { velocity: levels, ...notes } = track!
    return levels && readGrid(notes) && !readGrid(track!)
      ? 'Velocity steps do not match the notes' : 'Rule outside the step grid'
  }

  function shift(delta: number) {
    base = Math.max(lowest, Math.min(highest - rows + 1, base + delta))
    build()
  }
  down.onclick = () => shift(-12)
  up.onclick = () => shift(12)
  const bars = () => session.project.length
  get('roll-back').onclick = () => editor.focus((bar + bars() - 1) % bars())
  get('roll-next').onclick = () => editor.focus((bar + 1) % bars())
  get('roll-code').onclick = () => editor.code()

  return {
    show(next: Voice, at: number) {
      const before = steps()
      const moved = next.id !== track?.id || at !== bar
      track = next
      bar = at
      if (!visible()) return
      if (moved || piano.childElementCount === 0 || before !== steps()) {
        fit()
        build()
      } else if (events().some(event => event.taken && !inView(midi(event.note))) && refit()) build()
      else paint()
    },
    // Rebuild after the panel opens. While hidden it skips work on every bar change.
    open() {
      if (!track) return
      fit()
      build()
    },
    render(position: number) {
      const here = Math.floor(position) === bar
      playhead.hidden = !here
      if (here) playhead.style.left = (position - bar) * 100 + '%'
    },
  }
}
