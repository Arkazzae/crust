import type { monitorMix } from '../audio/score.ts'
import type { Session } from '../session/session.ts'
import { button, create, get, pad, pressed } from './dom.ts'
import { bindFader } from './fader.ts'
import { palette } from './timeline.ts'

export interface MixerActions {
  select(index: number): void
  /** Mute or solo changed. The timeline repaints and the sound follows. */
  changed(): void
  report(error: unknown): void
}

// One strip per track. Pan and volume are Strudel calls. Mute and solo only change what this tab plays.
export function mountMixer(session: Session, mix: ReturnType<typeof monitorMix>, actions: MixerActions) {
  const root = get('strips')
  let shape = ''
  let strips: {
    strip: HTMLElement, name: HTMLButtonElement, mute: HTMLButtonElement, solo: HTMLButtonElement,
    faders: ReturnType<typeof bindFader>[],
  }[] = []

  function fader(index: number, key: 'pan' | 'gain', label: string, fallback: number) {
    const row = create('label', 'prop')
    const input = create('input')
    const output = create('output')
    const name = session.project.tracks[index].name
    input.setAttribute('aria-label', `${name} ${label.toLowerCase()}`)
    row.append(create('span', '', label), input, output)
    return { row, binding: bindFader(input, { session, index, key, fallback, output, report: actions.report }) }
  }

  function build() {
    strips.forEach(item => item.faders.forEach(f => f.cancel()))
    root.replaceChildren()
    strips = session.project.tracks.map((track, i) => {
      const strip = create('section', 'strip')
      strip.style.setProperty('--tint', palette[i % palette.length])
      const name = button('', `Select ${track.name}`, () => actions.select(i))
      name.append(create('span', '', pad(i + 1)), create('strong', '', track.name))
      const pan = fader(i, 'pan', 'Pan', 0.5)
      const gain = fader(i, 'gain', 'Volume', 1)
      const ms = create('div', 'ms')
      const mute = button('M', 'Mute ' + track.name, () => {
        mix.channels[i].muted = !mix.channels[i].muted
        actions.changed()
      })
      const solo = button('S', 'Solo ' + track.name, () => {
        mix.channels[i].solo = !mix.channels[i].solo
        actions.changed()
      })
      ms.append(mute, solo)
      strip.append(name, pan.row, gain.row, ms)
      root.append(strip)
      return { strip, name, mute, solo, faders: [pan.binding, gain.binding] }
    })
  }

  function render() {
    if (get('mixer').hidden) return
    const next = session.project.tracks.map(track => track.id + track.name).join()
    if (next !== shape) {
      shape = next
      build()
    }
    strips.forEach((item, i) => {
      item.faders.forEach(f => f.paint())
      pressed(item.mute, mix.channels[i].muted)
      pressed(item.solo, mix.channels[i].solo)
      pressed(item.name, i === session.selected)
      item.strip.classList.toggle('quiet', !mix.audible(i))
    })
  }

  return {
    render,
    cancel() { strips.forEach(item => item.faders.forEach(f => f.cancel())) },
    rebuild() {
      shape = ''
      render()
    },
  }
}
