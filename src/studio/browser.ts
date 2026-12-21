import { devices, isUserPreset, presetsOf, type Device } from '../devices/devices.ts'
import { instruments } from '../project/instruments.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Session } from '../session/session.ts'
import { create, get, pad, pressed } from './dom.ts'
import { palette } from './timeline.ts'
import { instrumentButton, sampledNote, trackLimit } from './tracks.ts'

export interface BrowserActions {
  rack: { device: Device, preset: string | undefined, show(name: string): void, usePreset(name: string): void }
  select(index: number): void
  /** Shows the device rack in the lower panel. */
  showDevices(): void
  added(name: string): void
  /** Ask to load the sampled instruments after one is added. */
  sounds(): void
  /** Called after a choice, so a drawer can close on a small screen. */
  done(): void
  report(error: unknown): void
}

// The Browser finds tracks, adds instruments, picks effects and applies presets for the shown effect.
export function mountBrowser(session: Session, actions: BrowserActions) {
  const root = get('browser')
  const search = get<HTMLInputElement>('search')
  const list = get('browser-list')

  function attempt(change: () => void) {
    try {
      change()
      actions.done()
    } catch (error) {
      actions.report(error)
    }
    render()
  }

  function group(title: string, items: HTMLElement[], note?: string) {
    if (!items.length) return []
    const section = create('section')
    const heading = create('h3', '', title)
    heading.id = 'browse-' + title.toLowerCase()
    const body = create('div', 'assets')
    body.setAttribute('role', 'group')
    body.setAttribute('aria-labelledby', heading.id)
    body.append(...items)
    section.append(heading, body)
    if (note) section.append(create('p', 'note', note))
    return [section]
  }

  function asset(key: string, button: HTMLButtonElement) {
    button.classList.add('asset')
    button.dataset.key = key
    return button
  }

  function render() {
    if (root.hidden) return
    const query = search.value.trim().toLowerCase()
    const match = (...words: string[]) => words.some(word => word.toLowerCase().includes(query))
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined
    const full = session.project.tracks.length >= 8

    const tracks = session.project.tracks.flatMap((track, index) => {
      if (!match(track.name)) return []
      const button = create('button')
      button.style.setProperty('--tint', palette[index % palette.length])
      button.append(create('span', 'number', pad(index + 1)), create('span', '', track.name))
      button.setAttribute('aria-label', 'Select ' + track.name)
      pressed(button, index === session.selected)
      button.onclick = () => attempt(() => actions.select(index))
      return [asset('track:' + track.id, button)]
    })

    const instrumentsOf = (sampled: boolean) => instruments.flatMap(item => {
      if (Boolean(sampleOf(item.synth)) !== sampled) return []
      if (!match(item.name, item.synth, 'instrument', ...sampled ? ['sampled', 'sample'] : [])) return []
      const button = instrumentButton(item.key, item.name, () => attempt(() => {
        session.addTrack(item.key)
        actions.added(session.project.tracks[session.selected].name)
        if (sampled) actions.sounds()
      }))
      button.disabled = full
      return [asset('instrument:' + item.key, button)]
    })
    const sounds = instrumentsOf(false)
    const sampled = instrumentsOf(true)

    const { device, preset } = actions.rack
    const effects = devices.flatMap(item => {
      if (!match(item.name, item.kind, 'device', 'effect')) return []
      const button = create('button')
      button.innerHTML = `<svg viewBox="0 0 34 24" aria-hidden="true">${item.mark}</svg>`
      button.style.setProperty('--accent', item.color)
      const label = create('span')
      label.append(create('strong', '', item.name), create('small', '', item.kind))
      button.append(label)
      button.setAttribute('aria-label', `Show ${item.name}`)
      pressed(button, item === device)
      button.onclick = () => attempt(() => {
        actions.showDevices()
        actions.rack.show(item.name)
      })
      return [asset('effect:' + item.id, button)]
    })

    const presets = Object.keys(presetsOf(device)).flatMap(name => {
      if (!match(name, device.name, 'preset')) return []
      const saved = isUserPreset(device, name)
      const button = create('button', saved ? 'saved' : '')
      button.append(create('span', '', name))
      if (saved) button.append(create('small', '', 'Saved'))
      button.style.setProperty('--accent', device.color)
      button.setAttribute('aria-label', `${device.name} preset ${name}`)
      pressed(button, name === preset)
      button.onclick = () => attempt(() => {
        actions.showDevices()
        actions.rack.show(device.name)
        actions.rack.usePreset(name)
      })
      return [asset('preset:' + device.id + ':' + name, button)]
    })

    const found = [
      ...group('Tracks', tracks),
      ...group('Instruments', sounds, full && sounds.length ? trackLimit : undefined),
      ...group('Sampled', sampled, full && sampled.length ? trackLimit : sampledNote),
      ...group('Devices', effects),
      ...group(`${device.name} presets`, presets),
    ]
    list.replaceChildren(...found)
    if (!found.length) list.append(create('p', 'nothing', `Nothing matches “${search.value.trim()}”.`))
    if (focused) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus()
  }

  search.oninput = render
  // Escape clears the search first. On an empty field it reaches the drawer.
  search.onkeydown = event => {
    if (event.key !== 'Escape' || !search.value) return
    event.preventDefault()
    search.value = ''
    render()
  }
  return {
    render,
    focusSearch() {
      search.focus()
      search.select()
    },
  }
}
