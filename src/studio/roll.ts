import type { Voice } from '../audio/score.ts'
import { highest, lowest, midi, noteName, rest } from '../project/grid.ts'
import { ticks } from '../project/read.ts'
import { create, get, pad, pressed } from './dom.ts'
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
  let track: Voice | undefined
  let bar = -1
  let base = 60
  let rows = minRows
  let cells: HTMLButtonElement[][] = []
  let layer = create('div', 'notes')
  const playhead = create('i', 'playhead')
  // One cell is in the tab order. Arrow keys move through the rest.
  let cursor = { row: 0, step: 0 }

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

  function toggle(step: number, pitch: number) {
    const notes = [...session.notesAt(index(), bar)]
    notes[step] = notes[step] !== rest && midi(notes[step]) === pitch ? rest : noteName(pitch)
    editor.edit(notes)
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
          cell.onclick = () => toggle(step, pitch)
          cell.onkeydown = event => {
            const delta = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as const)[
              event.key as 'ArrowUp']
            if (!delta || event.altKey || event.metaKey || event.ctrlKey) return
            event.preventDefault()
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
    const outside = pitches.filter(pitch => pitch < base || pitch >= base + rows).length
    layer.replaceChildren(playhead, ...events().map((event, i) => {
      const block = create('i')
      const row = base + rows - 1 - pitches[i]
      block.hidden = row < 0 || row >= rows
      block.style.left = (event.start - bar) * 100 + '%'
      block.style.width = Math.min(event.duration, bar + 1 - event.start) * 100 + '%'
      block.style.top = row * 100 / rows + '%'
      block.style.height = 100 / rows + '%'
      return block
    }))
    if (track.grid) {
      const notes = session.notesAt(index(), bar)
      cells.forEach((line, row) => line.forEach((cell, step) =>
        pressed(cell, notes[step] !== rest && midi(notes[step]) === base + rows - 1 - row)))
    }
    label.textContent = 'Bar ' + pad(bar + 1)
    octave.textContent = noteName(base).toUpperCase()
    down.disabled = base - 12 < lowest
    up.disabled = base + 12 + rows - 1 > highest
    const out = outside ? ` · ${outside} ${outside === 1 ? 'note' : 'notes'} out of view` : ''
    hint.textContent = (track.grid ? 'Click a cell to place or remove a note' : 'Rule outside the 16-step grid') + out
    root.classList.toggle('rule', !track.grid)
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
      } else paint()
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
