import type { Arrangement } from '../import/arrange.ts'
import { create, get } from './dom.ts'

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + 's'}`

// Show what a MIDI file becomes before anything is written. The project opens only on confirmation.
export function showMidi(plan: Arrangement, open: () => void) {
  const dialog = get<HTMLDialogElement>('midi-dialog')
  get('midi-title').textContent = `Import ${plan.title}`
  get('midi-summary').textContent = `${+plan.bpm.toFixed(2)} BPM · ${plural(plan.bars, 'bar')} · `
    + `${plural(plan.tracks.length, 'track')} · ${plan.exact} of ${plural(plan.total, 'note')} play exactly as written`
  get('midi-tracks').querySelector('tbody')!.replaceChildren(...plan.tracks.map(track => {
    const row = create('tr')
    row.append(create('td', '', track.name), create('td', '', track.instrument),
      create('td', '', String(track.notes)), create('td', '', `${track.steps} steps`))
    return row
  }))
  const changes = plan.changes.length ? plan.changes : ['None. Every note fits the step grid as written.']
  get('midi-changes').replaceChildren(...changes.map(text => create('li', '', text)))
  get('cancel-midi').onclick = () => dialog.close()
  get('confirm-midi').onclick = () => {
    dialog.close()
    open()
  }
  dialog.showModal()
}
