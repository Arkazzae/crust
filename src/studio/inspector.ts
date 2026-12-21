import { moveNotes, rest, transposeToken, type Note } from '../project/grid.ts'
import { ticks, type Parameter, type Span } from '../project/read.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get, pad } from './dom.ts'
import { bindFader } from './fader.ts'
import { soundOptions } from './sound-menu.ts'
import { palette } from './timeline.ts'

export interface InspectorActions {
  code(range: Span): void
  report(error: unknown): void
  /** A sampled instrument was chosen. Load it. */
  sounds(): void
  /** Pick a MIDI file whose notes replace this track's. */
  midi(index: number): void
}

// What superdough's synths use when a track has no envelope calls.
const envelope: [Parameter, string, number][] = [
  ['attack', 'Attack', 0.001], ['decay', 'Decay', 0.05], ['sustain', 'Sustain', 0.6], ['release', 'Release', 0.01],
]

// The Inspector edits the selected track: its sound, level, envelope and the focused bar.
export function mountInspector(session: Session, actions: InspectorActions) {
  const root = get('inspector')
  const sound = get<HTMLSelectElement>('sound')
  const pattern = get('pattern')
  const svg = get('envelope')
  const tools = ['lower', 'raise', 'shift-left', 'shift-right', 'reverse'].map(id => get<HTMLButtonElement>(id))
  let shape = ''
  let faders: ReturnType<typeof bindFader>[] = []

  soundOptions(sound)
  sound.onchange = () => {
    attempt(() => session.setSound(session.selected, sound.value))
    if (sampleOf(sound.value)) actions.sounds()
  }
  const grid = get<HTMLSelectElement>('resolution')
  grid.onchange = () => attempt(() => session.setResolution(session.selected, Number(grid.value)))

  function attempt(change: () => void) {
    try {
      change()
    } catch (error) {
      actions.report(error)
    }
    render()
  }

  function fader(parent: HTMLElement, index: number, key: Parameter, label: string, fallback: number) {
    const row = create('label', 'prop')
    const input = create('input')
    const output = create('output')
    input.setAttribute('aria-label', label)
    row.append(create('span', '', label), input, output)
    parent.append(row)
    return bindFader(input, { session, index, key, fallback, output, report: actions.report })
  }

  function build() {
    faders.forEach(f => f.cancel())
    const index = session.selected
    const level = get('track-faders')
    const shapes = get('envelope-faders')
    level.replaceChildren()
    shapes.replaceChildren()
    faders = [
      fader(level, index, 'gain', 'Volume', 1),
      fader(level, index, 'pan', 'Pan', 0.5),
      ...envelope.map(([key, label, fallback]) => fader(shapes, index, key, label, fallback)),
    ]
  }

  function drawEnvelope() {
    const index = session.selected
    const [a, d, s, r] = envelope.map(([key, , fallback]) => session.controlAt(index, key) ?? fallback)
    const peak = 7 + Math.sqrt(a) * 36
    const hold = peak + Math.sqrt(d) * 35 + 7
    const fall = hold + 26
    const y = 53 - s * 46
    const end = fall + Math.sqrt(r) * 38 + 6
    const x = (n: number) => 4 + n * (171 / end)
    const path = `M4 54 L${x(peak)} 7 Q${x(peak + (hold - peak) * 0.32)} ${y} ${x(hold)} ${y} H${x(fall)} `
      + `Q${x(fall + (end - fall) * 0.28)} 53 175 54`
    svg.innerHTML = `<path fill="currentColor" opacity=".14" d="${path}Z"/>`
      + `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.7" vector-effect="non-scaling-stroke"/>`
  }

  function transform(change: (notes: string[]) => string[]) {
    const index = session.selected
    const bar = session.bar
    attempt(() => session.setNotes(index, bar, change([...session.notesAt(index, bar)])))
  }

  // Moving notes in time takes each note's velocity along.
  function place(at: (note: Note, steps: number) => Note) {
    const index = session.selected
    const bar = session.bar
    attempt(() => {
      const tokens = session.notesAt(index, bar)
      const moved = moveNotes(tokens, session.velocitiesAt(index, bar), note => at(note, tokens.length))
      session.setNotes(index, bar, moved.tokens, moved.values)
    })
  }

  function transpose(shift: number) {
    transform(notes => notes.map(note => transposeToken(note, shift)))
  }

  // Shifting moves whole notes and wraps them around the bar. A note that would cross the end is shortened.
  function shift(by: number) {
    place((note, steps) => {
      const step = (note.step + by + steps) % steps
      return { ...note, step, length: Math.min(note.length, steps - step) }
    })
  }

  get('lower').onclick = () => transpose(-1)
  get('raise').onclick = () => transpose(1)
  get('shift-left').onclick = () => shift(-1)
  get('shift-right').onclick = () => shift(1)
  const reverse = () => place((note, steps) => ({ ...note, step: steps - note.step - note.length }))
  get('reverse').onclick = reverse
  const replace = get<HTMLButtonElement>('replace-notes')
  replace.onclick = () => actions.midi(session.selected)
  // Removing a track asks first. Undo still brings it back exactly.
  const dialog = get<HTMLDialogElement>('remove-dialog')
  const remove = get<HTMLButtonElement>('remove-track')
  let removing = ''
  function askRemove() {
    const track = session.project.tracks[session.selected]
    if (session.project.tracks.length < 2) return
    removing = track.id
    get('remove-title').textContent = `Remove ${track.name}?`
    dialog.showModal()
  }
  remove.onclick = askRemove
  get('cancel-remove').onclick = () => dialog.close()
  get('confirm-remove').onclick = () => {
    dialog.close()
    const index = session.project.tracks.findIndex(track => track.id === removing)
    if (index >= 0) attempt(() => session.removeTrack(index))
  }

  get('inspector-code').onclick = () => {
    const track = session.project.tracks[session.selected]
    actions.code(track.grid?.[session.bar] ?? track.literal)
  }

  function render() {
    if (root.hidden) return
    const index = session.selected
    const track = session.project.tracks[index]
    if (!track) return
    const next = [track.id, index].join()
    if (next !== shape) {
      shape = next
      build()
    } else faders.forEach(f => f.paint())
    root.style.setProperty('--tint', palette[index % palette.length])
    get('inspector-number').textContent = pad(index + 1)
    get('inspector-name').textContent = track.name
    sound.value = track.synth
    sound.ariaLabel = track.name + ' sound'
    drawEnvelope()
    const bar = session.bar
    get('inspector-bar').textContent = 'Bar ' + pad(bar + 1)
    const notes = track.grid ? session.notesAt(index, bar) : undefined
    const count = notes?.filter(note => note !== rest).length ?? 0
    const total = notes?.length ?? ticks
    if (pattern.childElementCount !== total) pattern.replaceChildren(...Array.from({ length: total }, () => create('i')))
    pattern.style.setProperty('--steps', String(total))
    grid.value = String(total)
    grid.disabled = !notes
    grid.ariaLabel = track.name + ' grid'
    get('step-count').textContent = notes ? `${count} / ${total}` : 'Rule'
    pattern.querySelectorAll('i').forEach((dot, i) => dot.classList.toggle('on', !!notes && notes[i] !== rest))
    for (const button of tools) button.disabled = !count
    replace.disabled = !track.grid
    replace.title = track.grid ? '' : 'Only a track on the step grid takes notes from a MIDI file.'
    const only = session.project.tracks.length === 1
    remove.disabled = only
    remove.title = only ? 'A project keeps at least one track.' : ''
  }

  return {
    render, transpose, shift, reverse, remove: askRemove,
    cancel() { faders.forEach(f => f.cancel()) },
    rebuild() {
      shape = ''
      render()
    },
  }
}
