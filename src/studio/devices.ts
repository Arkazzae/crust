import type { Session } from '../session/session.ts'
import { fraction } from '../devices/controls.ts'
import {
  deviceOf, devices, isOn, presetChanges, presetNames, presetOf, presetsOf, spoken, stepPreset, type Device,
  type DeviceId, type Preset,
} from '../devices/devices.ts'
import { defaultTarget, targetText } from '../project/orbits.ts'
import type { Parameter, Span } from '../project/read.ts'
import { bindDial } from './dial.ts'
import { create, get, icon, pressed } from './dom.ts'
import { scale } from './scale.ts'
import { presetOptions } from './preset-menu.ts'
import { mountSynth } from './synth.ts'

export interface DeviceActions {
  /** The device on show changed, so the view can be saved. */
  pick(): void
  code(range: Span): void
  report(error: unknown): void
  savePreset(item: Device, values: Preset): void
  sounds(): void
}

const colors: Record<DeviceId, string[]> = {
  aura: ['#ff8046', '#ffb973', '#fa7559', '#e696ae', '#bc91ff'],
  prism: ['#917bd4', '#e1c0ff'],
  rust: ['#7acaff', '#5adaba', '#a9f3c1'],
  orbit: ['#508bff', '#91e6f4'],
  halo: ['#ff7ab8', '#ffc1e0', '#b58cff'],
  sway: ['#6fbf3f', '#d6f59a', '#5fd0a0'],
  tide: ['#3fb6ff', '#8ff0ff'],
  press: ['#a5c34a', '#e5f29a'],
  pump: ['#ff5f6d', '#ffb199'],
  nova: ['#ffcf5a'],
}

function graph(canvas: HTMLCanvasElement, id: DeviceId, [a, b, d, e, g]: number[], phase: number) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  const density = Math.min(2, devicePixelRatio)
  if (canvas.width !== Math.round(w * density) || canvas.height !== Math.round(h * density)) {
    canvas.width = Math.round(w * density)
    canvas.height = Math.round(h * density)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(density, 0, 0, density, 0, 0)
  c.clearRect(0, 0, w, h)
  c.lineWidth = scale()
  const gradient = c.createLinearGradient(0, 0, w, 0)
  colors[id].forEach((value, i, all) => gradient.addColorStop(i / (all.length - 1), value))
  c.strokeStyle = gradient
  const { sin, cos, PI } = Math
  for (let j = 0; j < 20; j++) {
    const f = j / 19
    c.globalAlpha = 0.4 + f * 0.5
    c.beginPath()
    for (let i = 0; i <= w; i++) {
      const x = i / w
      let v: number
      if (id === 'aura') {
        // Space spreads the lines. Repeats and size decide how much is left towards the right.
        const left = 1.23 - (1.15 - 0.42 * d - 0.42 * g) * x
        v = (1 + a * 0.3) * Math.pow(Math.abs(sin(x * PI)), 0.68) * left
          * sin((5.6 + b * 1.6) * PI * x + f * 2.7 + phase) * sin(3.2 * PI * x + f * (0.92 + e) + 0.17)
      } else if (id === 'prism') {
        const delta = x - (0.14 + a * 0.74) + f * 0.08
        v = 1.4 / (1 + Math.exp(-delta * 27)) - (0.4 + b) * Math.exp(-((delta + 0.04) ** 2) * 560)
          + 1 / (1 + Math.exp((x - d * 0.23) * 45)) - 0.6
      } else if (id === 'rust') {
        const resolution = Math.round(10 + b * 26)
        const wave = Math.tanh(sin(PI * (x * 6.6 - 1.6) + phase + f) * (1 + a * 6))
        v = Math.round(wave * resolution) / resolution * (0.4 + d) * (0.5 + f * 0.42)
      } else if (id === 'halo') {
        // A phaser sweeps notches through the sound. Rate moves them, depth deepens them, center places them.
        const center = 0.15 + d * 0.7 + 0.12 * sin(phase * (0.4 + a * 3))
        v = 0.55 * sin(14 * PI * x + f * 0.8) * (1 - (0.35 + b * 0.6) * Math.exp(-((x - center) ** 2) * 90))
          * (0.6 + f * 0.4)
      } else if (id === 'sway') {
        // A band passes and the rest is lost. The LFO moves it around its center.
        const center = 0.12 + a * 0.76 + e * 0.16 * sin(phase * (0.5 + d * 4))
        const band = Math.exp(-((x - center) ** 2) * (18 + b * 260))
        v = 0.9 * band * sin(34 * PI * x + f * 1.1) * (0.5 + f * 0.5) - 0.05
      } else if (id === 'tide') {
        // Tremolo shapes the level of a steady tone.
        const swell = 1 - b * 0.5 * (1 + sin(2 * PI * x * (1 + a * 6) + phase))
        v = 0.62 * swell * sin(26 * PI * x + f * 0.6) * (0.55 + f * 0.45)
      } else if (id === 'pump') {
        // Each beat dips the target and lets it swell back. Depth sets the dip, the others its timing.
        // Phase moves a quarter turn per cycle, so this scrolls one dip per beat.
        const beat = ((x * 2 - phase * 8 / PI) % 1 + 1) % 1
        const dip = 0.01 + d * 0.25
        const swell = 0.03 + e * 0.35
        const level = 1 - b * (beat < dip ? beat / dip : Math.exp(-(beat - dip) / swell))
        v = 0.8 * level * sin(30 * PI * x + f * 0.6) * (0.55 + f * 0.45)
      } else if (id === 'press') {
        // The transfer curve bends at the threshold. A higher ratio flattens what is above it.
        const knee = 0.25 + a * 0.6
        const slope = 1 / (1 + b * 6)
        const out = x < knee ? x : knee + (x - knee) * slope
        v = 0.85 - out * 1.5 - f * 0.03 + (d - 0.3) * 0.08 * sin(10 * PI * x + phase)
      } else {
        // Vibrato bends a steady wave. Rate sets the wobble, depth its width and tail the fade.
        const bend = b * 3 * sin((1 + a * 10) * PI * x + phase)
        v = (0.3 + d * 0.5) * sin(8 * PI * x + bend + f * 0.5) * cos((x - 0.5) * PI * 0.8) * (0.55 + f * 0.4)
      }
      c.lineTo(i, h * (0.5 + 0.37 * v))
    }
    c.stroke()
  }
}

export function mountDevices(session: Session, preference: string, actions: DeviceActions) {
  const prism = devices.find(item => item.id === 'prism')!
  let current = devices.find(item => item.name === preference) ?? prism
  let selected = -1
  let focus: Parameter | undefined
  let shape = ''
  let bindings: ReturnType<typeof bindDial>[] = []
  // Values of a switched-off device, by track ID, so switching it on again restores the sound.
  const memory = new Map<string, Map<DeviceId, number[]>>()
  // The preset applied last, by track and device, so twins with equal values keep their place when stepping.
  const applied = new Map<string, string>()
  const appliedKey = () => track().id + ':' + current.id
  const root = get('devices')
  const choices = get('choices')
  const readings = get('readings')
  const expression = get('expression')
  const heading = get('device')
  const preset = get<HTMLSelectElement>('preset')
  const showCode = get<HTMLButtonElement>('device-code')
  const canvas = root.querySelector('canvas')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let phase = 0
  let lastFrame = 0

  const track = () => session.project.tracks[selected]
  const active = (item: Device) => isOn(item, track().controls)
  function fallback(item: Device, i: number) {
    const key = item.controls[i].key
    // On a device that is on, a call the track leaves out plays at rest.
    const { rest } = item.controls[i]
    if (rest !== undefined && active(item)) return rest
    const start = key === 'duckorbit' ? defaultTarget(session.project.tracks, selected) : Object.values(item.presets)[0][key] ?? rest!
    return memory.get(track().id)?.get(item.id)?.[i] ?? start
  }
  const values = (item: Device) => item.controls.map((c, i) => session.controlAt(selected, c.key) ?? fallback(item, i))
  const named = (item: Device) => Object.fromEntries(item.controls.map((c, i) => [c.key, values(item)[i]]))
  const shownPreset = () => presetOf(current, named(current), undefined, applied.get(appliedKey()))
  const synth = mountSynth(session, {
    code: range => actions.code(range),
    report: error => actions.report(error),
    savePreset: (item, values) => actions.savePreset(item, values),
    sounds: () => actions.sounds(),
  })
  get('save-preset').onclick = () => actions.savePreset(current, spoken(current, named(current)))

  function redraw() {
    if (selected >= 0 && track() && current.id !== 'nova') {
      graph(canvas, current.id, current.controls.map((c, i) => fraction(c, values(current)[i])), reduce.matches ? 0 : phase)
    }
  }
  new ResizeObserver(redraw).observe(canvas)
  reduce.addEventListener('change', redraw)

  function attempt(change: () => void) {
    try {
      change()
    } catch (error) {
      actions.report(error)
    }
  }

  // Switching a device off removes its calls. Its values wait here until it comes back.
  function toggle(item: Device) {
    const voice = track()
    current = item
    focus = item.owns[0]
    if (active(item)) {
      const kept = memory.get(voice.id) ?? new Map<DeviceId, number[]>()
      kept.set(item.id, values(item))
      memory.set(voice.id, kept)
      attempt(() => session.setControls(selected, Object.fromEntries(item.owns.map(key => [key, null])), item.owns[0]))
    } else {
      const next = spoken(item, named(item))
      attempt(() => session.setControls(selected, next, item.owns[0]))
      if (active(item)) memory.get(voice.id)?.delete(item.id)
    }
    render()
    actions.pick()
  }

  const items = devices.map(item => {
    const row = create('div', 'insert')
    row.style.setProperty('--accent', item.color)
    const pick = create('button', 'pick')
    pick.setAttribute('aria-label', item.name)
    pick.title = `Show ${item.name}`
    pick.innerHTML = `<svg viewBox="0 0 34 24" aria-hidden="true">${item.mark}</svg>`
    const label = create('span')
    label.append(create('strong', '', item.name), create('small', '', item.kind))
    pick.append(label)
    pick.onclick = () => {
      current = item
      render()
      actions.pick()
    }
    const power = create('button', 'power')
    power.append(icon('power'))
    power.setAttribute('aria-label', item.name + ' power')
    power.onclick = () => toggle(item)
    // Nova is the sound itself and cannot be switched off.
    row.append(pick, ...item.id === 'nova' ? [] : [power])
    choices.append(row)
    return { item, row, pick, power }
  })

  preset.onchange = () => usePreset(preset.value)
  get('preset-prev').onclick = () => step(-1)
  get('preset-next').onclick = () => step(1)
  get('nova-prev').onclick = () => step(-1)
  get('nova-next').onclick = () => step(1)

  /** Apply the previous or next preset of the shown device. A switched-off device starts from its first preset. */
  function step(direction: 1 | -1) {
    if (selected < 0 || !track()) return
    const from = current.id === 'nova' ? synth.preset : active(current) ? shownPreset() : undefined
    const name = stepPreset(current, from, direction)
    usePreset(name, true)
    get('preset-status').textContent = `${current.name} preset ${name}`
  }

  /**
   * Apply the shown device's preset at this place in its list, for a MIDI program change. Returns what happened, or
   * nothing when no track is selected.
   */
  function program(number: number) {
    if (selected < 0 || !track()) return undefined
    const name = presetNames(current)[number]
    if (!name) return `${current.name} has ${presetNames(current).length} presets, so program ${number + 1} chooses none.`
    usePreset(name, true)
    const text = `${current.name} preset ${name}`
    get('preset-status').textContent = text
    return text
  }

  // Consecutive presets on one device and track are one undo step, so undo returns to the sound before browsing.
  // Stepping onto a sampled instrument leaves loading to the note bar rather than opening a question mid-browse.
  function usePreset(name: string, stepping = false) {
    if (!presetsOf(current)[name]) return
    if (current.id === 'nova') {
      synth.usePreset(name, stepping)
      return render()
    }
    focus = current.owns[0]
    // A preset leaves a kept control such as Pump's target alone, so one that switches the device on writes it first.
    const changes = presetChanges(current, name)
    current.controls.forEach((c, i) => {
      if (current.keeps?.includes(c.key) && track().controls[c.key] === undefined) changes[c.key] = fallback(current, i)
    })
    memory.get(track().id)?.delete(current.id)
    const key = appliedKey()
    attempt(() => {
      session.setControls(selected, changes, focus, undefined, 'preset:' + key)
      applied.set(key, name)
    })
    render()
  }

  showCode.onclick = () => {
    const arg = track().controls[parameter() ?? current.owns[0]]
    if (arg) actions.code({ start: arg.start, end: arg.end })
  }

  function parameter() {
    const controls = track()?.controls
    if (!controls) return undefined
    if (focus && controls[focus] && current.controls.some(c => c.key === focus)) return focus
    return current.controls.find(c => controls[c.key])?.key
  }

  function writeExpression() {
    const voice = track()
    expression.replaceChildren()
    showCode.disabled = !active(current)
    if (!active(current)) {
      expression.textContent = 'Off'
      return
    }
    const chosen = parameter()
    for (const c of current.controls) {
      const arg = voice.controls[c.key]
      if (!arg) continue
      const now = session.controlAt(selected, c.key)
      const text = now !== arg.value ? String(now) : session.project.source.slice(arg.start, arg.end)
      expression.append(`.${c.key}(`, create('b', c.key === chosen ? 'chosen' : '', text), ')')
    }
  }

  function writePreset() {
    presetOptions(preset, current)
    preset.ariaLabel = current.name + ' preset'
    get('save-preset').ariaLabel = `Save ${current.name} preset`
    get('preset-prev').ariaLabel = `Previous ${current.name} preset`
    get('preset-next').ariaLabel = `Next ${current.name} preset`
    preset.value = shownPreset() ?? 'Custom'
  }

  function buildKnobs() {
    const voice = track()
    const on = active(current)
    const focused = readings.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key : undefined
    bindings.forEach(binding => binding.cancel())
    readings.replaceChildren()
    bindings = current.controls.map((c, i) => {
      const item = create('div')
      item.dataset.key = c.key
      item.append(create('dt', '', c.label), create('dd'))
      readings.append(item)
      return bindDial(item, {
        session, index: selected, control: c, name: `${current.name} ${c.label}`,
        fallback: fallback(current, i), original: voice.initial?.[c.key] ?? fallback(current, i), enabled: on,
        report: actions.report,
        describe: c.key === 'duckorbit' ? value => {
          const target = targetText(session.project.tracks, value)
          return { text: target.text, full: target.full, warn: on && target.empty }
        } : undefined,
        touched() {
          focus = c.key
          writeExpression()
        },
      })
    })
    if (focused) readings.querySelector<HTMLElement>(`[data-key="${focused}"] .dial`)?.focus({ preventScroll: true })
  }

  function render() {
    const voice = track()
    if (!voice) return
    const on = active(current)
    root.style.setProperty('--accent', current.color)
    root.classList.toggle('off', !on)
    root.classList.toggle('synth', current.id === 'nova')
    for (const { item, row, pick, power } of items) {
      const live = active(item)
      pressed(pick, item === current)
      pressed(power, live)
      power.title = `Turn ${item.name} ${live ? 'off' : 'on'}`
      row.classList.toggle('off', !live)
    }
    if (current.id === 'nova') {
      shape = ''
      bindings.forEach(binding => binding.cancel())
      return synth.render(selected)
    }
    synth.hide()
    heading.innerHTML = `<svg viewBox="0 0 34 24" aria-hidden="true">${current.mark}</svg>`
    heading.append(current.name)
    // Rebuild the dials only when their calls appear or disappear. Otherwise keep focus and repaint.
    const next = [voice.id, selected, current.id, on, ...current.controls.map(c => !!voice.controls[c.key])].join()
    if (next !== shape) {
      shape = next
      buildKnobs()
    } else bindings.forEach(binding => binding.paint())
    writePreset()
    writeExpression()
    redraw()
  }

  return {
    cancel() {
      bindings.forEach(binding => binding.cancel())
      synth.cancel()
    },
    get name() { return current.name },
    get device() { return current },
    /** The preset the shown device matches, if it is on. */
    get preset() {
      if (!track() || !active(current)) return undefined
      return current.id === 'nova' ? synth.preset : shownPreset()
    },
    show(name: string) {
      const item = devices.find(device => device.name === name)
      if (!item) return
      current = item
      render()
      actions.pick()
    },
    usePreset,
    step,
    program,
    /** The control Code should reveal for this track. */
    get parameter() { return current.id === 'nova' ? undefined : parameter() },
    resetSelection(device?: string) {
      selected = -1
      shape = ''
      if (device) current = devices.find(item => item.name === device) ?? prism
    },
    refresh: render,
    select(index: number, control?: Parameter) {
      const target = control ? deviceOf(control) : undefined
      if (index === selected && (!target || target === current)) return
      selected = index
      if (target) {
        current = target
        focus = control
      }
      render()
    },
    render(time: number, position: number) {
      if (selected < 0 || reduce.matches || current.id === 'prism' || current.id === 'nova' || !active(current)
        || time - lastFrame < 50 || root.hidden) return
      phase = position * Math.PI / 2
      lastFrame = time
      redraw()
    },
  }
}
