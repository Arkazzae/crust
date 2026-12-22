import type { Voice } from '../audio/score.ts'
import { hold, noteAt, notesIn, pitchesOf, rest, resized, shifted, withNote, withoutNote, type Note } from '../project/grid.ts'
import { isHit } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get, pad, pressed } from './dom.ts'

// Studio views edit the focused bar through one shared editor.
export interface BarEditor {
  session: Session
  track(): Voice
  /** A bar's steps and velocities to show, with a take that is still recording or an edit that is still a gesture. */
  notes(bar: number): readonly string[]
  levels(bar: number): readonly number[]
  /** A bar's steps to edit. A take that shows on the track is written first, so an edit starts from what is on show. */
  begin(bar: number): readonly string[]
  edit(notes: readonly string[]): void
  /** Write the velocity of each step in the focused bar. */
  velocity(values: readonly number[]): void
  /** Start a gesture on a bar's notes, heard and shown as it moves and written on release. */
  gesture(bar: number): ReturnType<Session['beginNotes']> | undefined
  /** Hear a pitch with the track's sound. While the project plays, only when asked for by itself. */
  hear(pitch: number, level: number, alone?: boolean): void
  focus(bar: number): void
  engage(): void
  code(): void
}

function describe(tokens: readonly string[], step: number) {
  const token = tokens[step]
  if (token === rest) return 'rest'
  if (token === hold) return 'holds ' + noteAt(tokens, step)!.pitches.join(' ')
  const pitches = pitchesOf(token)
  return pitches.length > 1 ? 'chord ' + pitches.join(' ') : token
}
const tuning: Record<string, number> = { ArrowUp: 1, ArrowDown: -1, PageUp: 12, PageDown: -12 }

export function mountKeys(editor: BarEditor) {
  const { session } = editor
  // A note switched off is remembered, so switching its step on again restores its pitches and length.
  const held = new Map<string, Note>()
  const label = get('bar')
  const rule = get<HTMLButtonElement>('rule')
  const pads = get('steps')
  let track: Voice | undefined
  let bar = -1
  let current = -1
  let swallow = false
  type Gesture = { id: number, y: number, step: number, note: Note, edit?: ReturnType<Session['beginNotes']> }
  let gesture: Gesture | undefined

  const index = () => session.selected
  const memory = (step: number) => `${track!.id}:${track!.clips[bar]}:${step}`

  // The note at a step, or the one a rest takes when it is switched on or tuned:
  // the note it had, else the pitches of the nearest note before it.
  function sounding(tokens: readonly string[], step: number): Note {
    const own = noteAt(tokens, step)
    if (own) return own
    const kept = held.get(memory(step))
    if (kept) return { ...kept, step }
    const notes = notesIn(tokens)
    const near = notes.filter(note => note.step < step).at(-1) ?? notes[0]
    // A drum plays its recording as is on c2.
    return { step, length: 1, pitches: near?.pitches ?? [track!.events[0]?.note ?? (isHit(track!.synth, track!.controls) ? 'c2' : 'c4')] }
  }

  function toggle(step: number) {
    const tokens = editor.begin(bar)
    const own = noteAt(tokens, step)
    if (own) held.set(memory(own.step), own)
    editor.edit(own ? withoutNote(tokens, own.step) : withNote(tokens, sounding(tokens, step)))
  }

  function tune(step: number, delta: number) {
    const tokens = editor.begin(bar)
    const note = sounding(tokens, step)
    editor.edit(withNote(tokens, { ...note, pitches: shifted(note.pitches, delta) }))
  }

  function resize(step: number, delta: number) {
    const tokens = editor.begin(bar)
    const note = noteAt(tokens, step)
    const next = note && resized(tokens, note, delta)
    if (next) editor.edit(next)
  }

  function end(commit: boolean) {
    const active = gesture
    if (!active) return
    gesture = undefined
    const key = keys[active.step]
    if (key.hasPointerCapture(active.id)) key.releasePointerCapture(active.id)
    key.classList.remove('pushed')
    if (commit) active.edit?.finish()
    else active.edit?.cancel()
    paint()
  }

  let keys: HTMLButtonElement[] = []
  // One key per step of the bar, in banks of four.
  function layout(count: number) {
    if (keys.length === count) return
    keys = Array.from({ length: count }, (_, step) => make(step))
    const banks = []
    for (let i = 0; i < count; i += 4) {
      const bank = create('div', 'bank')
      bank.append(...keys.slice(i, i + 4))
      banks.push(bank)
    }
    pads.replaceChildren(...banks)
    pads.classList.toggle('fine', count > 16)
    current = -1
  }

  function make(step: number) {
    const key = create('button')
    key.append(create('small', '', pad(step + 1)), create('b'))
    key.tabIndex = step ? -1 : 0
    key.onclick = () => {
      if (swallow) swallow = false
      else if (track?.grid) toggle(step)
    }
    key.onpointerdown = event => {
      if (gesture || !event.isPrimary || event.button !== 0 || !track?.grid) return
      swallow = false
      editor.engage()
      gesture = { id: event.pointerId, y: event.clientY, step, note: sounding(editor.begin(bar), step) }
      key.setPointerCapture(event.pointerId)
      key.classList.add('pushed')
    }
    key.onpointermove = event => {
      const active = gesture
      if (active?.id !== event.pointerId) return
      const distance = active.y - event.clientY
      if (!active.edit && Math.abs(distance) < 6) return
      // A vertical drag tunes the step. The first movement starts one undoable gesture.
      active.edit ??= session.beginNotes(index(), bar)
      swallow = true
      const pitches = shifted(active.note.pitches, Math.round(distance / (event.shiftKey ? 26 : 10)))
      active.edit.move(withNote(active.edit.initial, { ...active.note, pitches }))
      paint()
    }
    key.onpointerup = event => {
      if (gesture?.id === event.pointerId) end(true)
    }
    key.onpointercancel = key.onlostpointercapture = event => {
      if (gesture?.id === event.pointerId) end(false)
    }
    key.onkeydown = event => {
      if (event.key === 'Escape' && gesture) return end(false)
      if (event.metaKey || event.ctrlKey || event.altKey || gesture) return
      if (['ArrowRight', 'ArrowLeft'].includes(event.key) && event.shiftKey) {
        // Shift with an arrow lengthens or shortens the note.
        event.preventDefault()
        if (track?.grid) resize(step, event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (['ArrowRight', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault()
        const next = keys[(step + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length]
        key.tabIndex = -1
        next.tabIndex = 0
        next.focus()
        return
      }
      if (!track?.grid) return
      const delta = tuning[event.key]
      if (delta) {
        event.preventDefault()
        tune(step, event.shiftKey && Math.abs(delta) === 1 ? delta * 12 : delta)
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        if (noteAt(editor.begin(bar), step)) toggle(step)
      }
    }
    return key
  }
  layout(16)
  rule.onclick = () => editor.code()
  const bars = () => session.project.length
  get('bar-back').onclick = () => editor.focus((bar + bars() - 1) % bars())
  get('bar-next').onclick = () => editor.focus((bar + 1) % bars())

  function paint() {
    if (!track) return
    const editable = !!track.grid
    pads.hidden = !editable
    rule.hidden = editable
    label.textContent = 'Bar ' + pad(bar + 1)
    if (!editable) {
      const { source } = session.project
      rule.querySelector('code')!.textContent = source.slice(track.literal.start, track.literal.end)
      return
    }
    const tokens = editor.notes(bar)
    layout(tokens.length)
    keys.forEach((key, step) => {
      const token = tokens[step]
      const pitches = pitchesOf(token)
      const on = token !== rest
      // A chord shows its lowest note and how many more it plays. A hold continues the key before it.
      key.querySelector('b')!.textContent = pitches.length ? pitches[0] + (pitches.length > 1 ? ` +${pitches.length - 1}` : '')
        : on ? '' : '–'
      key.classList.toggle('rest', !on)
      key.classList.toggle('hold', token === hold)
      key.classList.toggle('chord', pitches.length > 1)
      key.classList.toggle('taken', !!track!.grid![bar].steps[step].taken)
      pressed(key, on)
      key.setAttribute('aria-label', `Step ${step + 1}, ${describe(tokens, step)}`)
      key.title = `Step ${step + 1} · Click to switch ${on ? 'off' : 'on'} · Drag or use ↑ ↓ to tune · Shift ← → to change length`
    })
  }

  return {
    get active() { return !!gesture },
    show(next: Voice, at: number) {
      if (gesture && (next.id !== track?.id || at !== bar)) end(false)
      track = next
      bar = at
      paint()
    },
    render(position: number) {
      const count = keys.length
      const step = Math.floor(position) === bar ? Math.floor(position * count) % count : -1
      if (step === current) return
      current = step
      keys.forEach((key, i) => key.classList.toggle('current', i === step))
    },
    cancel: () => end(false),
  }
}
