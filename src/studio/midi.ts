import type { Addition, Arrangement, ArrangedTrack, Replacement } from '../import/arrange.ts'
import { create, get } from './dom.ts'

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + 's'}`

type Shown = {
  title: string
  summary: string
  tracks: ArrangedTrack[]
  changes: string[]
  note: string
  confirm: string
  parts?: { names: string[], chosen: number, choose(part: number): void }
}

// One dialog shows what a MIDI file becomes before anything is written. Nothing changes until confirmation.
function show(shown: Shown, confirm: () => void) {
  const dialog = get<HTMLDialogElement>('midi-dialog')
  get('midi-title').textContent = shown.title
  get('midi-summary').textContent = shown.summary
  get('midi-tracks').querySelector('tbody')!.replaceChildren(...shown.tracks.map(track => {
    const row = create('tr')
    row.append(create('td', '', track.name), create('td', '', track.instrument),
      create('td', '', String(track.notes)), create('td', '', `${track.steps} steps`))
    return row
  }))
  const changes = shown.changes.length ? shown.changes : ['None. Every note fits the step grid as written.']
  get('midi-changes').replaceChildren(...changes.map(text => create('li', '', text)))
  get('midi-note').textContent = shown.note
  get('confirm-midi').textContent = shown.confirm
  const field = get('midi-part-field')
  const select = get<HTMLSelectElement>('midi-part')
  field.hidden = !shown.parts || shown.parts.names.length < 2
  if (shown.parts) {
    const { names, chosen, choose } = shown.parts
    select.replaceChildren(...names.map((name, i) => {
      const option = create('option', '', name)
      option.value = String(i)
      return option
    }))
    select.value = String(chosen)
    select.onchange = () => choose(Number(select.value))
  }
  get('cancel-midi').onclick = () => dialog.close()
  get('confirm-midi').onclick = () => {
    dialog.close()
    confirm()
  }
  if (!dialog.open) dialog.showModal()
}

const exactly = (exact: number, total: number) => `${exact} of ${plural(total, 'note')} play exactly as written`

export function showMidi(plan: Arrangement, open: () => void) {
  show({
    title: `Import ${plan.title}`,
    summary: `${+plan.bpm.toFixed(2)} BPM · ${plural(plan.bars, 'bar')} · ${plural(plan.tracks.length, 'track')} · ${exactly(plan.exact, plan.total)}`,
    tracks: plan.tracks, changes: plan.changes, confirm: 'Open as new project',
    note: 'Each track starts at its instrument’s volume, with velocities measured against its loudest note. The file opens as a new project, and the current one stays in your local projects.',
  }, open)
}

export function showAddition(plan: Addition, add: () => void) {
  const count = plan.tracks.length
  show({
    title: `Add ${plan.title}`,
    summary: `${+plan.bpm.toFixed(2)} BPM · ${plural(plan.bars, 'bar')} · ${plural(count, 'new track')} · ${exactly(plan.exact, plan.total)}`,
    tracks: plan.tracks, changes: plan.changes, confirm: count === 1 ? 'Add 1 track' : `Add ${count} tracks`,
    note: 'The new tracks join this project at its tempo and length, each at its instrument’s volume. Undo removes them all at once.',
  }, add)
}

/** The part menu shows again with the new choice, so the summary always matches the part that will be written. */
export function showReplacement(plan: Replacement, track: { name: string, sound: string }, choose: (part: number) => void,
  replace: () => void) {
  show({
    title: `Replace the notes of ${track.name}`,
    summary: `${+plan.bpm.toFixed(2)} BPM · ${plural(plan.bars.length, 'bar')} · ${exactly(plan.exact, plan.total)}`,
    tracks: [{ name: track.name, instrument: track.sound, notes: plan.total, steps: plan.count }],
    changes: plan.changes, confirm: 'Replace notes',
    note: `${track.name} keeps its sound, devices and volume. Its notes and velocities come from the file. Undo brings back the old ones.`,
    parts: { names: plan.parts, chosen: plan.part, choose },
  }, replace)
}
