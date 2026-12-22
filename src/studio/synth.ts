import {
  devices, nova, presetChanges, presetOf, presetsOf, sectionOn, shapes, soundNames, type Device, type Preset, type Section,
} from '../devices/devices.ts'
import { novaAt, novaInBars, novaLikeBar, partInBars, playsAt, stretchAt, stretches, type Stretch } from '../devices/stretches.ts'
import { soundAt, turns, type Parameter, type Span } from '../project/read.ts'
import { isOwnName } from '../project/samples.ts'
import { sampleOf } from '../project/sounds.ts'
import type { Controls, Session } from '../session/session.ts'
import { mountChanges } from './changes.ts'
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
  /** Show a bar of this track, as a click on its clip does. */
  choose(bar: number): void
}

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
  // Nova plays one sound all along until a change is made. From then on every edit is for the bars that sound alike.
  const all = () => stretches(nova, track(), session.project.length)
  const changing = () => all().length > 1
  const here = () => stretchAt(nova, track(), session.project.length, session.bar)
  const sound = () => session.soundOf(selected)
  const on = (part: Section) => changing() ? playsAt(part, track(), session.bar) : sectionOn(part, track().controls)
  const values = (): Partial<Record<Parameter, number>> => Object.fromEntries(
    (changing() ? Object.keys(novaAt(nova, track(), session.bar)) as Parameter[] : nova.controls.map(c => c.key))
      .map(key => [key, session.controlAt(selected, key)]))
  const shownPreset = () => presetOf(nova, values(), sound(), applied.get(track().id))
  function nameIn({ from, to }: Stretch) {
    if (session.bar >= from && session.bar < to) return shownPreset() ?? 'Custom'
    return presetOf(nova, novaAt(nova, track(), from), soundAt(track(), from), applied.get(track().id)) ?? 'Custom'
  }

  /** Make a change, or say why it cannot be made. */
  function attempt(change: () => void) {
    try {
      change()
      return true
    } catch (error) {
      actions.report(error)
      return false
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

  /** Prism's cutoff for a track without one. */
  const cutoff = Object.values(prism.presets)[0].lpf!

  // In a song where Nova changes, a module switches off for these bars and keeps playing in the others.
  function toggleHere(part: Section) {
    const voice = track()
    const kept = memory.get(voice.id) ?? new Map<string, number[]>()
    const chosen = Object.fromEntries(part.controls.map((c, i) => [c.key, fallback(part, i)]))
    const live = on(part)
    if (live) {
      kept.set(part.id, part.controls.map((c, i) => session.controlAt(selected, c.key) ?? fallback(part, i)))
      memory.set(voice.id, kept)
    }
    attempt(() => session.setControls(selected,
      partInBars(nova, part, voice, session.project, here(), cutoff, live ? undefined : chosen), part.controls[0].key))
  }

  /** Give Nova a preset in some bars of the song. */
  function soundIn(name: string, range: Stretch, stepping = false) {
    const id = track().id
    const next = novaInBars(nova, track(), session.project, range, presetsOf(nova)[name], cutoff)
    memory.delete(id)
    const done = attempt(() => {
      session.setControls(selected, next.controls, undefined, next.sound, `preset:${id}:nova:${range.from}`)
      applied.set(id, name)
    })
    if (done && !stepping && sampleOf(sound())) actions.sounds()
    return done
  }

  function copyBar(range: Stretch, like: number) {
    const next = novaLikeBar(nova, track(), session.project.length, range, like, cutoff)
    attempt(() => session.setControls(selected, next.controls, undefined, next.sound))
  }

  const changes = mountChanges(get('nova-changes'), {
    choose: bar => actions.choose(bar),
    start(name, bar) {
      const before = session.project
      if (!soundIn(name, { from: bar, to: here().to })) return
      if (session.project !== before) actions.choose(bar)
      else actions.report(new Error(`${name} already plays from bar ${bar + 1} on.`))
    },
    move(from, to) {
      if (to < from) copyBar({ from: to, to: from }, from)
      else copyBar({ from, to }, from - 1)
    },
    remove({ from, to }) {
      copyBar({ from, to }, from > 0 ? from - 1 : to)
    },
  })

  function toggle(part: Section) {
    if (changing()) return toggleHere(part)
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
    if (changing()) return void soundIn(name, here(), stepping)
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
    const { value } = oscillator
    attempt(() => session.setSound(selected, value))
    oscillator.value = sound()
    if (sampleOf(value) && sound() === value) actions.sounds()
  }
  get('nova-save').onclick = () => {
    const present = Object.fromEntries(Object.entries(values()).filter(([key]) => track().controls[key as Parameter]))
    // A preset belongs to this browser, not to a project, so it never names one of the project's own samples.
    const synth = sound()
    actions.savePreset(nova, { ...isOwnName(synth) ? {} : { sound: synth }, ...present })
  }
  preset.onchange = () => usePreset(preset.value)
  showCode.onclick = () => {
    const { sound } = track()
    actions.code({ start: sound.start + 1, end: sound.end - 1 })
  }

  function visible(part: Section) {
    return shapes(part, sound()) || on(part)
  }

  function build() {
    const voice = track()
    const focused = modules.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-key], [data-section]') : undefined
    const focusKey = focused?.dataset.key ?? (focused?.dataset.section ? 'power:' + focused.dataset.section : undefined)
    bindings.forEach(binding => binding.cancel())
    bindings = []
    modules.replaceChildren(...nova.sections!.filter(visible).map(part => {
      const live = on(part)
      const box = create('section', 'module' + (live ? '' : ' off'))
      box.dataset.part = part.id
      const power = create('button', 'power')
      power.dataset.section = part.id
      power.append(icon('power'))
      power.ariaLabel = `Nova ${part.name} power`
      power.title = `Turn ${part.name} ${live ? 'off' : 'on'}`
      pressed(power, live)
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
          fallback: fallback(part, i), original: voice.initial?.[c.key] ?? fallback(part, i), enabled: live,
          report: actions.report, touched() {},
        }))
      }
      if (!shapes(part, sound())) {
        dials.append(create('p', 'note', `${soundNames[sound() as keyof typeof soundNames] ?? sampleOf(sound())?.label ?? sound()} ignores this module.`))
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
    oscillator.value = sound()
    presetOptions(preset, nova)
    preset.value = shownPreset() ?? 'Custom'
    const { start, end } = voice.sound
    expression.replaceChildren('.s(', create('b', '', session.project.source.slice(start, end)), ')')
    const { length } = session.project
    const { fast, slow } = voice.controls
    changes.show(length < 2 || fast || slow ? undefined : {
      item: nova, length, bar: session.bar, stretches: all(), names: all().map(nameIn),
      locked: turns.includes(sound()) ? undefined : 'The kick and sampled instruments play the whole song.',
    })
    const next = [voice.id, sound(), ...nova.sections!.map(part => `${visible(part)}${on(part)}`)].join()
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
    /** Light the stretch that sounds. */
    play: changes.play,
    /** The preset the track's sound matches. */
    get preset() { return track() ? shownPreset() : undefined },
  }
}
