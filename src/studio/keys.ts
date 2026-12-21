import type { Voice } from '../audio/score.ts'
import { highest, lowest, midi, noteName, rest } from '../project/grid.ts'
import type { Session } from '../session/session.ts'
import { create, get, pad, pressed } from './dom.ts'

// Studio views edit the focused bar through one shared editor.
export interface BarEditor {
  session: Session
  track(): Voice
  edit(notes: readonly string[]): void
  focus(bar: number): void
  engage(): void
  code(): void
}

const clamp = (value: number) => Math.max(lowest, Math.min(highest, value))
const tuning: Record<string, number> = { ArrowUp: 1, ArrowDown: -1, PageUp: 12, PageDown: -12 }

export function mountKeys(editor: BarEditor) {
  const { session } = editor
  // A step switched off remembers its pitch, so switching it on again restores it.
  const held = new Map<string, string>()
  const label = get('bar')
  const rule = get<HTMLButtonElement>('rule')
  const pads = get('steps')
  let track: Voice | undefined
  let bar = -1
  let current = -1
  let swallow = false
  type Gesture = { id: number, y: number, step: number, pitch: number, edit?: ReturnType<Session['beginNotes']> }
  let gesture: Gesture | undefined

  const index = () => session.selected
  const memory = (step: number) => `${track!.id}:${track!.clips[bar]}:${step}`

  // The pitch a rest takes when it is switched on or tuned.
  function sounding(notes: readonly string[], step: number) {
    if (notes[step] !== rest) return notes[step]
    return held.get(memory(step)) ?? notes.slice(0, step).reverse().find(note => note !== rest)
      ?? notes.find(note => note !== rest) ?? track!.events[0]?.note ?? 'c4'
  }

  function toggle(step: number) {
    const notes = [...session.notesAt(index(), bar)]
    if (notes[step] === rest) notes[step] = sounding(notes, step)
    else {
      held.set(memory(step), notes[step])
      notes[step] = rest
    }
    editor.edit(notes)
  }

  function tune(step: number, delta: number) {
    const notes = [...session.notesAt(index(), bar)]
    notes[step] = noteName(clamp(midi(sounding(notes, step)) + delta))
    editor.edit(notes)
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
    pads.style.setProperty('--banks', String(banks.length))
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
      gesture = { id: event.pointerId, y: event.clientY, step, pitch: midi(sounding(session.notesAt(index(), bar), step)) }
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
      const notes = [...active.edit.initial]
      notes[step] = noteName(clamp(active.pitch + Math.round(distance / (event.shiftKey ? 26 : 10))))
      active.edit.move(notes)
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
        if (session.notesAt(index(), bar)[step] !== rest) toggle(step)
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
    const notes = session.notesAt(index(), bar)
    layout(notes.length)
    keys.forEach((key, step) => {
      const note = notes[step]
      const on = note !== rest
      key.querySelector('b')!.textContent = on ? note : '–'
      key.classList.toggle('rest', !on)
      pressed(key, on)
      key.setAttribute('aria-label', `Step ${step + 1}, ${on ? note : 'rest'}`)
      key.title = `Step ${step + 1} · Click to switch ${on ? 'off' : 'on'} · Drag or use ↑ ↓ to tune`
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
