import { instruments } from '../project/instruments.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get, icon, type Icon } from './dom.ts'

export const instrumentIcons: Record<string, Icon> = {
  keys: 'keys', bass: 'sine', kick: 'record', pad: 'waveform', pluck: 'guitar', lead: 'sawtooth',
  saw: 'sawtooth', bell: 'sound', pulse: 'sine', hat: 'record',
  piano: 'keys', marimba: 'sound', vibraphone: 'sound', kalimba: 'guitar',
  bassdrum: 'record', snare: 'record', hihat: 'record', clap: 'record',
}
export const sampledNote = 'Sampled instruments load from strudel.b-cdn.net once you allow it.'
export const trackLimit = 'A project holds up to eight tracks. Remove one to add another.'

export function instrumentButton(key: string, name: string, add: () => void) {
  const button = create('button')
  button.append(icon(instrumentIcons[key] ?? 'keys'), create('span', '', name))
  button.setAttribute('aria-label', `Add ${name} track`)
  button.onclick = add
  return button
}

// The Arranger's add menu lists the instruments. Each one appends a track with empty bars.
export function mountTrackMenu(session: Session, actions: { report(error: unknown): void, added(name: string): void, sounds(): void }) {
  const menu = get<HTMLDetailsElement>('add-track')
  const summary = menu.querySelector('summary')!
  const list = get('instruments')
  const limit = get('track-limit')
  limit.textContent = trackLimit

  function close(focus: boolean) {
    menu.open = false
    if (focus) summary.focus()
  }

  const button = (item: typeof instruments[number]) => instrumentButton(item.key, item.name, () => {
    close(true)
    try {
      session.addTrack(item.key)
      actions.added(session.project.tracks[session.selected].name)
      if (sampleOf(item.synth)) actions.sounds()
    } catch (error) {
      actions.report(error)
    }
  })
  const sampled = create('strong', '', 'Sampled')
  sampled.title = sampledNote
  list.replaceChildren(
    ...instruments.filter(item => !sampleOf(item.synth)).map(button),
    sampled,
    ...instruments.filter(item => sampleOf(item.synth)).map(button),
  )

  function render() {
    const full = session.project.tracks.length >= 8
    for (const button of list.querySelectorAll('button')) button.disabled = full
    limit.hidden = !full
  }
  menu.ontoggle = render
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return
    event.preventDefault()
    close(true)
  })
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target as Node)) close(false)
  })
  return { render, close: () => close(false) }
}
