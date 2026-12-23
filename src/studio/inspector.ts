import { moveNotes, noteName, rest, transposeToken, type Note } from '../project/grid.ts'
import { ticks, type Parameter, type Span } from '../project/read.ts'
import { baseNotes, baseOf, isOwnName, speedFor } from '../project/samples.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { playedEnvelope } from '../project/instruments.ts'
import { create, get, pad } from './dom.ts'
import type { Freezer } from './freeze.ts'
import type { Samples } from './samples.ts'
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
  samples: Pick<Samples, 'choose' | 'rename' | 'info' | 'ready'>
  /** A bar as the other views show it, and a call before an edit so that a take on the track is written first. */
  notes: { at(index: number, bar: number): readonly string[], settle(index: number): void }
  freezer: Freezer
}

const envelope: [Parameter, string][] = [['attack', 'Attack'], ['decay', 'Decay'], ['sustain', 'Sustain'], ['release', 'Release']]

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
  grid.onchange = () => {
    const steps = Number(grid.value)
    actions.notes.settle(session.selected)
    attempt(() => session.setResolution(session.selected, steps))
  }

  // An own sample: its name, base note, how long it plays and where it starts and ends.
  const own = get('own-sample')
  const rename = get<HTMLInputElement>('sample-rename')
  const base = get<HTMLSelectElement>('base-note')
  const play = get<HTMLSelectElement>('sample-play')
  const fileNote = get('sample-file-note')
  const relink = get<HTMLButtonElement>('relink-sample')
  const option = (value: string, label: string) => Object.assign(create('option', '', label), { value })
  const custom = option('custom', 'Custom speed')
  custom.disabled = true
  base.replaceChildren(option('drum', 'None (drum, c2)'), ...baseNotes.map(note => option(String(note), noteName(note))), custom)
  base.onchange = () => attempt(() => session.setControls(session.selected,
    { speed: base.value === 'drum' ? null : speedFor(Number(base.value)) }, 'speed'))
  play.onchange = () => attempt(() => session.setControls(session.selected, { release: play.value === 'held' ? 0.1 : null }, 'release'))
  rename.onchange = () => {
    const from = session.project.tracks[session.selected].synth
    const to = rename.value.trim()
    if (to === from) return
    try {
      actions.samples.rename(from, to)
      rename.removeAttribute('aria-invalid')
    } catch (error) {
      rename.setAttribute('aria-invalid', 'true')
      actions.report(error)
    }
    render()
  }
  rename.onkeydown = event => {
    if (event.key === 'Escape') {
      rename.value = session.project.tracks[session.selected].synth
      rename.removeAttribute('aria-invalid')
    }
  }
  relink.onclick = () => actions.samples.choose({ kind: 'relink', name: session.project.tracks[session.selected].synth })
  get('load-sample').onclick = () => actions.samples.choose({ kind: 'track', index: session.selected })
  let ends: ReturnType<typeof bindFader> | undefined

  function attempt(change: () => void) {
    try {
      change()
    } catch (error) {
      actions.report(error)
    }
    render()
  }

  function fader(parent: HTMLElement, index: number, key: Parameter, label: string, fallback: number | (() => number)) {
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
    const trims = get('sample-faders')
    level.replaceChildren()
    shapes.replaceChildren()
    trims.replaceChildren()
    const sampled = isOwnName(session.project.tracks[index].synth)
    const trim = sampled ? [fader(trims, index, 'begin', 'Start', 0), fader(trims, index, 'end', 'End', 1)] : []
    ends = trim[1]
    faders = [
      ...trim,
      fader(level, index, 'gain', 'Volume', 1),
      fader(level, index, 'pan', 'Pan', 0.5),
      // A missing envelope call shows what SuperDough plays without it, which depends on the calls that are there.
      ...envelope.map(([key, label], i) => fader(shapes, index, key, label, () => played(index)[i])),
    ]
  }

  function renderSample(index: number) {
    const track = session.project.tracks[index]
    own.hidden = !isOwnName(track.synth)
    if (own.hidden) return
    if (document.activeElement !== rename) rename.value = track.synth
    rename.ariaLabel = track.name + ' sample name'
    const speed = track.controls.speed?.value
    const note = speed === undefined ? 'drum' : String(baseOf(speed) ?? 'custom')
    base.value = [...base.options].some(item => item.value === note) ? note : 'custom'
    base.ariaLabel = track.name + ' base note'
    const held = track.controls.release !== undefined
    play.value = held ? 'held' : 'whole'
    play.ariaLabel = track.name + ' plays'
    const end = ends?.input
    if (end) {
      end.disabled = held
      end.title = held ? 'The note’s length and the release decide where the sound stops.' : ''
    }
    const info = actions.samples.info(track.synth)
    const ready = actions.samples.ready(track.synth)
    fileNote.classList.toggle('missing', !ready)
    fileNote.textContent = ready && info
      ? `${info.file} · ${info.seconds < 10 ? info.seconds.toFixed(2) : info.seconds.toFixed(1)} s · kept in this browser`
      : `This browser has no file for ${track.synth}, so its track is silent.`
    relink.hidden = ready
  }

  // Faders being replaced paint once more, possibly for a track that was just removed.
  function played(index: number) {
    const synth = session.project.tracks[index]?.synth ?? ''
    return playedEnvelope(envelope.map(([key]) => session.controlAt(index, key)), !!sampleOf(synth) || isOwnName(synth))
  }

  function drawEnvelope() {
    const index = session.selected
    const [a, d, s, r] = played(index)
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
    actions.notes.settle(index)
    attempt(() => session.setNotes(index, bar, change([...session.notesAt(index, bar)])))
  }

  // Moving notes in time takes each note's velocity along.
  function place(at: (note: Note, steps: number) => Note) {
    const index = session.selected
    const bar = session.bar
    actions.notes.settle(index)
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
  const freeze = get<HTMLButtonElement>('freeze-track')
  freeze.title = 'Play this track from a recording, so its sound and effects take next to nothing. Any change to it plays live again.'
  freeze.onclick = () => actions.freezer.toggle(session.selected)
  function renderFreeze() {
    const track = session.project.tracks[session.selected]
    if (root.hidden || !track) return
    freeze.lastElementChild!.textContent = actions.freezer.labelOf(session.selected)
    freeze.classList.toggle('on', !!actions.freezer.stateOf(track.id))
  }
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
    const next = [track.id, index, isOwnName(track.synth)].join()
    if (next !== shape) {
      shape = next
      build()
    } else faders.forEach(f => f.paint())
    root.style.setProperty('--tint', palette[index % palette.length])
    get('inspector-number').textContent = pad(index + 1)
    get('inspector-name').textContent = track.name
    sound.value = session.soundOf(index)
    sound.ariaLabel = track.name + ' sound'
    drawEnvelope()
    const bar = session.bar
    get('inspector-bar').textContent = 'Bar ' + pad(bar + 1)
    const notes = track.grid ? actions.notes.at(index, bar) : undefined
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
    renderFreeze()
    replace.disabled = !track.grid
    replace.title = track.grid ? '' : 'Only a track on the step grid takes notes from a MIDI file.'
    renderSample(index)
    const only = session.project.tracks.length === 1
    remove.disabled = only
    remove.title = only ? 'A project keeps at least one track.' : ''
  }

  return {
    render, renderFreeze, transpose, shift, reverse, remove: askRemove,
    cancel() { faders.forEach(f => f.cancel()) },
    rebuild() {
      shape = ''
      render()
    },
  }
}
