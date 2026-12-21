import {
  devices, presetChanges, presetOf, presetsOf, sectionOn, soundNames, type Device, type Preset, type Section,
} from '../devices/devices.ts'
import type { Parameter, Span } from '../project/read.ts'
import { isOwnName } from '../project/samples.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Controls, Session } from '../session/session.ts'
import { bindDial } from './dial.ts'
import { presetOptions } from './preset-menu.ts'
import { create, get, icon, pressed } from './dom.ts'
import { soundOptions } from './sound-menu.ts'

export interface SynthActions {
  code(range: Span): void
  report(error: unknown): void
  savePreset(item: Device, values: Preset): void
  /** A sampled instrument was chosen. Load it. */
  sounds(): void
}

const nova = devices.find(item => item.id === 'nova')!
const prism = devices.find(item => item.id === 'prism')!

// Nova is the track's sound: the oscillator in .s() and modules that each write a few calls.
export function mountSynth(session: Session, actions: SynthActions) {
  const root = get('synth')
  const oscillator = get<HTMLSelectElement>('oscillator')
  const preset = get<HTMLSelectElement>('nova-preset')
  const modules = get('modules')
  const showCode = get<HTMLButtonElement>('nova-code')
  const expression = get('nova-expression')
  let selected = -1
  let shape = ''
  let bindings: ReturnType<typeof bindDial>[] = []
  // Values of a switched-off module, by track ID, so switching it on again restores them.
  const memory = new Map<string, Map<string, number[]>>()
  // The preset applied last, by track ID, so twins with equal values keep their place when stepping.
  const applied = new Map<string, string>()

  get('nova-title').innerHTML = `<svg viewBox="0 0 34 24" aria-hidden="true">${nova.mark}</svg>`
  get('nova-title').append(nova.name)
  oscillator.ariaLabel = 'Nova oscillator'
  soundOptions(oscillator)

  const track = () => session.project.tracks[selected]
  const values = (): Partial<Record<Parameter, number>> =>
    Object.fromEntries(nova.controls.map(c => [c.key, session.controlAt(selected, c.key)]))
  const shownPreset = () => presetOf(nova, values(), track().synth, applied.get(track().id))

  function attempt(change: () => void) {
    try {
      change()
    } catch (error) {
      actions.report(error)
    }
  }

  function fallback(part: Section, i: number) {
    return memory.get(track().id)?.get(part.id)?.[i] ?? part.start[i]
  }

  // A filter envelope or LFO moves Prism's cutoff, so it brings the cutoff along when the track has none.
  function needs(parts: Section[], changes: Controls) {
    for (const key of new Set(parts.flatMap(part => part.needs ?? []))) {
      if (track().controls[key] === undefined && changes[key] === undefined) {
        changes[key] = Object.values(prism.presets)[0][key] ?? null
      }
    }
    return changes
  }

  function toggle(part: Section) {
    const voice = track()
    if (sectionOn(part, voice.controls)) {
      const kept = memory.get(voice.id) ?? new Map<string, number[]>()
      kept.set(part.id, part.controls.map((c, i) => session.controlAt(selected, c.key) ?? fallback(part, i)))
      memory.set(voice.id, kept)
      attempt(() => session.setControls(selected, Object.fromEntries(part.controls.map(c => [c.key, null])), part.controls[0].key))
    } else {
      const changes: Controls = Object.fromEntries(part.controls.map((c, i) => [c.key, fallback(part, i)]))
      attempt(() => session.setControls(selected, needs([part], changes), part.controls[0].key))
      if (sectionOn(part, track().controls)) memory.get(voice.id)?.delete(part.id)
    }
  }

  function usePreset(name: string, stepping = false) {
    const chosen = presetsOf(nova)[name]
    if (!chosen) return
    const changes = presetChanges(nova, name)
    const used = nova.sections!.filter(part => part.controls.some(c => chosen[c.key] !== undefined))
    const id = track().id
    memory.delete(id)
    attempt(() => {
      session.setControls(selected, needs(used, changes), undefined, chosen.sound, 'preset:' + id + ':nova')
      applied.set(id, name)
    })
    if (chosen.sound && sampleOf(chosen.sound) && !stepping) actions.sounds()
  }

  oscillator.onchange = () => {
    attempt(() => session.setSound(selected, oscillator.value))
    if (sampleOf(oscillator.value)) actions.sounds()
  }
  get('nova-save').onclick = () => {
    const present = Object.fromEntries(Object.entries(values()).filter(([key]) => track().controls[key as Parameter]))
    // A preset belongs to this browser, not to a project, so it never names one of the project's own samples.
    const { synth } = track()
    actions.savePreset(nova, { ...isOwnName(synth) ? {} : { sound: synth }, ...present })
  }
  preset.onchange = () => usePreset(preset.value)
  showCode.onclick = () => {
    const { sound } = track()
    actions.code({ start: sound.start + 1, end: sound.end - 1 })
  }

  function visible(part: Section) {
    const voice = track()
    return part.sounds.includes(voice.synth) || sectionOn(part, voice.controls)
  }

  function build() {
    const voice = track()
    const focused = modules.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-key], [data-section]') : undefined
    const focusKey = focused?.dataset.key ?? (focused?.dataset.section ? 'power:' + focused.dataset.section : undefined)
    bindings.forEach(binding => binding.cancel())
    bindings = []
    modules.replaceChildren(...nova.sections!.filter(visible).map(part => {
      const on = sectionOn(part, voice.controls)
      const box = create('section', 'module' + (on ? '' : ' off'))
      box.dataset.part = part.id
      const power = create('button', 'power')
      power.dataset.section = part.id
      power.append(icon('power'))
      power.ariaLabel = `Nova ${part.name} power`
      power.title = `Turn ${part.name} ${on ? 'off' : 'on'}`
      pressed(power, on)
      power.onclick = () => toggle(part)
      const header = create('div', 'head')
      header.append(create('h4', '', part.name), power)
      const dials = create('dl', 'dials')
      for (const [i, c] of part.controls.entries()) {
        const item = create('div')
        item.dataset.key = c.key
        item.append(create('dt', '', c.label), create('dd'))
        dials.append(item)
        bindings.push(bindDial(item, {
          session, index: selected, control: c, name: `Nova ${part.name} ${c.label}`,
          fallback: fallback(part, i), original: voice.initial?.[c.key] ?? fallback(part, i), enabled: on,
          report: actions.report, touched() {},
        }))
      }
      if (!part.sounds.includes(voice.synth)) {
        dials.append(create('p', 'note', `${soundNames[voice.synth as keyof typeof soundNames] ?? sampleOf(voice.synth)?.label ?? voice.synth} ignores this module.`))
      }
      box.style.setProperty('--accent', nova.color)
      box.append(header, dials)
      return box
    }))
    if (focusKey?.startsWith('power:')) {
      modules.querySelector<HTMLElement>(`[data-section="${focusKey.slice(6)}"]`)?.focus({ preventScroll: true })
    } else if (focusKey) {
      modules.querySelector<HTMLElement>(`[data-key="${focusKey}"] .dial`)?.focus({ preventScroll: true })
    }
  }

  function render(index: number) {
    selected = index
    const voice = track()
    if (!voice) return
    root.hidden = false
    oscillator.value = voice.synth
    presetOptions(preset, nova)
    preset.value = shownPreset() ?? 'Custom'
    const { sound } = voice
    expression.replaceChildren('.s(', create('b', '', session.project.source.slice(sound.start, sound.end)), ')')
    const next = [voice.id, voice.synth, ...nova.sections!.map(part => `${visible(part)}${sectionOn(part, voice.controls)}`)].join()
    if (next !== shape) {
      shape = next
      build()
    } else bindings.forEach(binding => binding.paint())
  }

  return {
    render,
    hide() {
      root.hidden = true
      shape = ''
      bindings.forEach(binding => binding.cancel())
    },
    cancel() { bindings.forEach(binding => binding.cancel()) },
    usePreset,
    /** The preset the track's sound matches. */
    get preset() { return track() ? shownPreset() : undefined },
  }
}
