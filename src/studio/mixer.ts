import { decibels, masterLevels, masterRange, type Master, type MasterLevel } from '../audio/master.ts'
import type { monitorMix } from '../audio/score.ts'
import { delayClashes, onOrbit, orbitOf } from '../project/orbits.ts'
import type { Session } from '../session/session.ts'
import { button, create, get, pad, pressed } from './dom.ts'
import { bindFader } from './fader.ts'
import { palette } from './timeline.ts'

export interface MixerActions {
  select(index: number): void
  /** Mute or solo changed. The timeline repaints and the sound follows. */
  changed(): void
  report(error: unknown): void
  master(): Master
  /** The master changed. Save it once a drag ends. */
  setMaster(master: Master, save: boolean): void
}

const buses = Array.from({ length: 16 }, (_, i) => i)

// One strip per track. Bus, pan, volume and sends are Strudel calls. Mute and solo only change what this tab plays.
export function mountMixer(session: Session, mix: ReturnType<typeof monitorMix>, actions: MixerActions) {
  const root = get('strips')
  let shape = ''
  let strips: {
    strip: HTMLElement, name: HTMLButtonElement, mute: HTMLButtonElement, solo: HTMLButtonElement,
    bus: HTMLSelectElement, clash: HTMLElement, faders: ReturnType<typeof bindFader>[],
  }[] = []

  function fader(index: number, key: 'pan' | 'gain' | 'room' | 'delay', label: string, fallback: number) {
    const row = create('label', 'prop')
    const input = create('input')
    const output = create('output')
    const name = session.project.tracks[index].name
    input.setAttribute('aria-label', `${name} ${label.toLowerCase()}`)
    row.append(create('span', '', label), input, output)
    return { row, binding: bindFader(input, { session, index, key, fallback, output, report: actions.report }) }
  }

  // The master strip shapes playback and, by default, exports. It is not part of the Strudel source.
  const names: Record<MasterLevel, string> = { gain: 'Gain', low: 'Low', mid: 'Mid', high: 'High' }
  const master = create('section', 'strip bus-master')
  master.setAttribute('aria-label', 'Master')
  const limiter = button('Limiter', 'Master limiter', () => {
    actions.setMaster({ ...actions.master(), limit: !actions.master().limit }, true)
    paintMaster()
  })
  limiter.title = 'Holds peaks under -0.3 dBFS'
  const masterHead = create('div', 'head')
  masterHead.append(create('strong', '', 'Master'), limiter)
  const levels = masterLevels.map(key => {
    const row = create('label', 'prop')
    const input = create('input')
    const output = create('output')
    Object.assign(input, { type: 'range', min: String(-masterRange), max: String(masterRange), step: '0.5' })
    input.setAttribute('aria-label', 'Master ' + names[key].toLowerCase())
    row.append(create('span', '', names[key]), input, output)
    const change = (save: boolean) => {
      actions.setMaster({ ...actions.master(), [key]: input.valueAsNumber }, save)
      paintMaster()
    }
    input.oninput = () => change(false)
    input.onchange = () => change(true)
    // A double-click returns a level to 0 dB.
    input.ondblclick = () => {
      input.valueAsNumber = 0
      change(true)
    }
    return { key, row, input, output }
  })
  const eq = create('div', 'eq')
  eq.append(...levels.slice(1).map(level => level.row))
  const note = create('p', 'note', 'Saved with this project in this browser. The .strudel file plays without it.')
  master.append(masterHead, levels[0].row, eq, note)

  function paintMaster() {
    const now = actions.master()
    pressed(limiter, now.limit)
    for (const { key, input, output } of levels) {
      if (document.activeElement !== input) input.valueAsNumber = now[key]
      input.ariaValueText = decibels(now[key])
      input.style.setProperty('--fill', (now[key] + masterRange) / (2 * masterRange) * 100 + '%')
      // The three EQ columns are narrow, so their readings leave out the unit.
      output.textContent = key === 'gain' ? decibels(now[key]) : decibels(now[key]).replace(' dB', '')
    }
  }

  function build() {
    strips.forEach(item => item.faders.forEach(f => f.cancel()))
    root.replaceChildren()
    strips = session.project.tracks.map((track, i) => {
      const strip = create('section', 'strip')
      strip.style.setProperty('--tint', palette[i % palette.length])
      const name = button('', `Select ${track.name}`, () => actions.select(i))
      name.append(create('span', '', pad(i + 1)), create('strong', '', track.name))
      // The bus is the Strudel orbit. Tracks on one bus share its echo and space, and Pump lowers them together.
      const bus = create('select', 'bus')
      bus.ariaLabel = track.name + ' bus'
      bus.title = 'Bus (.orbit). Tracks on one bus share echo and space, and Pump lowers them together.'
      bus.append(...buses.map(n => Object.assign(create('option'), { value: String(n) })))
      bus.onchange = () => {
        try {
          session.setControl(i, 'orbit', Number(bus.value))
        } catch (error) {
          actions.report(error)
        }
        render()
      }
      const head = create('div', 'head')
      head.append(name, bus)
      const pan = fader(i, 'pan', 'Pan', 0.5)
      const gain = fader(i, 'gain', 'Volume', 1)
      const sends = create('div', 'sends')
      const space = fader(i, 'room', 'Space', 0)
      const echo = fader(i, 'delay', 'Echo', 0)
      space.row.title = 'Reverb send (.room)'
      echo.row.title = 'Delay send (.delay)'
      sends.append(space.row, echo.row)
      const clash = create('p', 'clash')
      clash.hidden = true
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
      strip.append(head, pan.row, gain.row, sends, ms, clash)
      root.append(strip)
      return { strip, name, mute, solo, bus, clash, faders: [pan.binding, gain.binding, space.binding, echo.binding] }
    })
    root.append(master)
  }

  function render() {
    if (get('mixer').hidden) return
    const next = session.project.tracks.map(track => track.id + track.name).join()
    if (next !== shape) {
      shape = next
      build()
    }
    paintMaster()
    const tracks = session.project.tracks
    const clashes = delayClashes(tracks)
    strips.forEach((item, i) => {
      item.faders.forEach(f => f.paint())
      // The other buses list their tracks, so sharing one is a deliberate choice. The menu shows only the number.
      const orbit = orbitOf(tracks[i])
      buses.forEach(n => {
        const others = n === orbit ? [] : onOrbit(tracks, n).map(track => track.name)
        item.bus.options[n].textContent = `Bus ${n}` + (others.length ? ` · ${others.join(', ')}` : '')
      })
      item.bus.value = String(orbit)
      item.clash.hidden = !clashes.has(orbit)
      item.clash.textContent = `Echo times differ on bus ${orbit}`
      item.clash.title = 'Tracks on one bus share its echo, and the latest note sets the time for all of them.'
      item.strip.classList.toggle('clashing', clashes.has(orbit))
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
