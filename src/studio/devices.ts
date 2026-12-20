import type { Session } from '../session/session.ts'
import { cutoff } from '../devices/cutoff.ts'
import { bindCutoff } from './cutoff.ts'
import type { Parameter } from '../project/read.ts'
import { button, create, get, pressed } from './dom.ts'

type Field = [Parameter, string, number, number]
interface Device {
  name: string
  color: string
  mark: string
  fields: Field[]
}

// The rack displays the exact parameters in the selected Strudel voice.
const devices: Device[] = [
  {
    name: 'Aura', color: '#ff9258',
    mark: [10, 17, 24].map(x => `<ellipse cx="${x}" cy="12" rx="8" ry="11" transform="rotate(25 ${x} 12)"/>`).join(''),
    fields: [['delay', 'Echo', 0, 0.8], ['delaytime', 'Time', 0.05, 0.8], ['room', 'Space', 0, 0.95]],
  },
  {
    name: 'Prism', color: '#ba9bff',
    mark: [0, 7, 14].map(x => `<path d="M${x+1} 21l9 -19 9 19Z"/>`).join(''),
    fields: [['lpf', 'Cutoff', cutoff.min, cutoff.max], ['lpq', 'Resonance', 0, 12], ['hpf', 'Low cut', 20, 1200]],
  },
  {
    name: 'Rust', color: '#71dbbe',
    mark: [0, 8, 16].map(x => `<path d="M${x+1} 20l5 -16h11l-5 16Z"/>`).join(''),
    fields: [['distort', 'Drive', 0, 1], ['crush', 'Bits', 3, 16], ['postgain', 'Level', 0, 1.3]],
  },
]

function reading(key: Parameter, value: number) {
  switch (key) {
    case 'lpf': case 'hpf': return value >= 1000 ? value / 1000 + ' kHz' : value + ' Hz'
    case 'delaytime': return Math.round(value * 1000) + ' ms'
    case 'lpq': return value + ' Q'
    case 'crush': return value + ' bit'
    default: return Math.round(value * 100) + '%'
  }
}

function graph(canvas: HTMLCanvasElement, name: string, [a, b, d]: number[], phase: number) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  const scale = Math.min(2, devicePixelRatio)
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(scale, 0, 0, scale, 0, 0)
  c.clearRect(0, 0, w, h)
  const gradient = c.createLinearGradient(0, 0, w, 0)
  const colors = name === 'Aura' ? ['#ff8046', '#ffb973', '#fa7559', '#e696ae', '#bc91ff']
    : name === 'Prism' ? ['#917bd4', '#e1c0ff'] : ['#7acaff', '#5adaba', '#a9f3c1']
  colors.forEach((value, i) => gradient.addColorStop(i / (colors.length - 1), value))
  c.strokeStyle = gradient
  const { sin, PI } = Math
  for (let j = 0; j < 20; j++) {
    const f = j / 19
    c.globalAlpha = 0.4 + f * 0.5
    c.beginPath()
    for (let i = 0; i <= w; i++) {
      const x = i / w
      let v: number
      if (name === 'Aura') {
        v = (1 + a * 0.3) * Math.pow(Math.abs(sin(x * PI)), 0.68) * (1.23 - 0.67 * x)
          * sin((5.6 + b * 1.6) * PI * x + f * 2.7 + phase) * sin(3.2 * PI * x + f * (0.92 + d) + 0.17)
      } else if (name === 'Prism') {
        const delta = x - (0.14 + a * 0.74) + f * 0.08
        v = 1.4 / (1 + Math.exp(-delta * 27)) - (0.4 + b) * Math.exp(-((delta + 0.04) ** 2) * 560)
          + 1 / (1 + Math.exp((x - d * 0.23) * 45)) - 0.6
      } else {
        const resolution = Math.round(10 + b * 26)
        const wave = Math.tanh(sin(PI * (x * 6.6 - 1.6) + phase + f) * (1 + a * 6))
        v = Math.round(wave * resolution) / resolution * (0.4 + d) * (0.5 + f * 0.42)
      }
      c.lineTo(i, h * (0.5 + 0.37 * v))
    }
    c.stroke()
  }
}

export function mountDevices(session: Session, preference: string, onPick: () => void) {
  let selected = -1
  let binding: ReturnType<typeof bindCutoff> | undefined
  let token: HTMLElement | undefined
  const choices = get('choices')
  const canvas = document.querySelector<HTMLCanvasElement>('.scope canvas')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const prism = devices.find(device => device.name === 'Prism')!
  let current = devices.find(item => item.name === preference) ?? prism
  let values: number[] = []
  let phase = 0
  let lastFrame = 0
  function redraw() {
    if (values.length) graph(canvas, current.name, values, reduce.matches ? 0 : phase)
  }
  new ResizeObserver(redraw).observe(canvas)
  reduce.addEventListener('change', redraw)

  function show(device?: Device) {
    binding?.cancel()
    binding = undefined
    token = undefined
    const track = session.project.tracks[selected]
    const details = get('readings')
    const expression = get('expression')
    details.replaceChildren()
    expression.replaceChildren()
    canvas.hidden = !device
    if (!device) {
      values = []
      get('device').textContent = track.synth
      get('device-hint').textContent = 'No mapped controls'
      expression.textContent = '.s("' + track.synth + '")'
      return
    }
    current = device
    get('device-hint').textContent = device === prism && track.controls.lpf ? 'Drag Cutoff' : 'Preview'
    get('device').innerHTML = `<svg viewBox="0 0 34 24">${device.mark}</svg>${device.name}`
    get('devices').style.setProperty('--accent', device.color)
    for (const item of choices.querySelectorAll('button')) pressed(item, item.textContent === device.name)
    values = device.fields.map(([key, label, min, max]) => {
      const control = track.controls[key]
      if (!control) {
        const empty = create('div', 'unmapped')
        empty.append(create('dt', '', label), create('dd', '', '—'))
        details.append(empty)
        return 0
      }
      const n = control.value
      const ratio = key === 'lpf' ? cutoff.fraction(n)
        : key === 'hpf' ? Math.log(n / min) / Math.log(max / min) : (n - min) / (max - min)
      const part = Math.max(0, Math.min(1, ratio))
      const item = create('div')
      item.style.setProperty('--angle', part * 270 + 'deg')
      item.append(create('dt', '', label), create('dd', '', reading(key, n)))
      details.append(item)
      const argument = create('b', '', String(n))
      expression.append('.' + key + '(', argument, ')')
      if (key === 'lpf') {
        token = argument
        binding = bindCutoff(item, session, selected, track.initialCutoff ?? n)
      }
      return part
    })
    redraw()
  }

  return {
    cancel() { binding?.cancel() },
    get name() { return current.name },
    resetSelection(device?: string) {
      selected = -1
      if (device) current = devices.find(item => item.name === device) ?? prism
    },
    get parameter() { return current.fields.find(([key]) => session.project.tracks[selected].controls[key])?.[0] },
    refresh() {
      if (!binding || !token) return
      binding.paint()
      const value = session.cutoffAt(selected)
      token.textContent = String(value)
      values[0] = cutoff.fraction(value)
      redraw()
    },
    select(index: number, focusCutoff = false) {
      if (index === selected && (!focusCutoff || current === prism)) return
      binding?.cancel()
      selected = index
      const track = session.project.tracks[index]
      const available = devices.filter(device => device.fields.some(([key]) => track.controls[key]))
      choices.replaceChildren()
      for (const device of available) {
        const item = button(device.name, device.name, () => { show(device); onPick() })
        item.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 34 24" style="color:${device.color}">${device.mark}</svg>`)
        choices.append(item)
      }
      if (focusCutoff || (!available.includes(current) && available.includes(prism))) current = prism
      show(available.includes(current) ? current : available[0])
    },
    render(time: number, position: number) {
      if (!values.length || reduce.matches || current.name === 'Prism' || time - lastFrame < 50 || get('devices').hidden) return
      phase = position * Math.PI / 2
      lastFrame = time
      redraw()
    },
  }
}
