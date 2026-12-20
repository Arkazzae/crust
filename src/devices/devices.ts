import type { Parameter } from '../project/read.ts'
import { control, type Control } from './controls.ts'

export type DeviceId = 'aura' | 'prism' | 'rust' | 'orbit'

export interface Device {
  id: DeviceId
  name: string
  kind: string
  color: string
  /** SVG content for a 34 × 24 view box. */
  mark: string
  controls: Control[]
  /** Calls that switch the device on. Shared calls such as release stay when it is off. */
  owns: Parameter[]
  /** Values in control order. The first preset is the starting sound. */
  presets: Record<string, number[]>
}

function device(id: DeviceId, name: string, kind: string, color: string, mark: string,
  keys: Parameter[], owns: Parameter[], presets: Record<string, number[]>,
  labels: Partial<Record<Parameter, string>> = {}): Device {
  const controls = keys.map(key => ({ ...control(key), label: labels[key] ?? control(key).label }))
  for (const values of Object.values(presets)) {
    if (values.length !== controls.length) throw new Error(`Check the ${name} presets.`)
  }
  return { id, name, kind, color, mark, controls, owns, presets }
}

// Every device writes ordinary Strudel controls. Presets come from Crust 03.
export const devices: Device[] = [
  device('aura', 'Aura', 'Stereo space', '#ff9258',
    [10, 17, 24].map(x => `<ellipse cx="${x}" cy="12" rx="8" ry="11" transform="rotate(25 ${x} 12)"/>`).join(''),
    ['delay', 'delaytime', 'room'], ['delay', 'delaytime', 'room'], {
      'Night tunnel': [0.29, 0.37, 0.49],
      'Small room': [0.045, 0.11, 0.14],
      'Wide hall': [0.13, 0.56, 0.73],
      'Tape echo': [0.42, 0.235, 0.19],
    }),
  device('prism', 'Prism', 'Filter', '#ba9bff',
    [0, 7, 14].map(x => `<path d="M${x + 1} 21l9 -19 9 19Z"/>`).join(''),
    ['lpf', 'lpq', 'hpf'], ['lpf', 'lpq', 'hpf'], {
      'Soft glass': [3400, 2.2, 90],
      'Underwater': [670, 3, 36],
      'Telephone': [2700, 5.6, 650],
      'Open air': [13500, 0.8, 48],
    }),
  device('rust', 'Rust', 'Saturation', '#71dbbe',
    [0, 8, 16].map(x => `<path d="M${x + 1} 20l5 -16h11l-5 16Z"/>`).join(''),
    ['distort', 'crush', 'postgain'], ['distort', 'crush', 'postgain'], {
      'Warm tape': [0.12, 13, 0.83],
      'Soft dust': [0.068, 10, 0.78],
      'Arcade': [0.17, 6, 0.58],
      'Overdrive': [0.63, 11, 0.5],
    }),
  device('orbit', 'Orbit', 'Vibrato', '#78bbff',
    [-40, 0, 40].map(n => `<ellipse cx="17" cy="12" rx="15" ry="5" transform="rotate(${n} 17 12)"/>`).join(''),
    ['vib', 'vibmod', 'release'], ['vib', 'vibmod'], {
      'Slow drift': [2, 0.13, 0.43],
      'Glass bell': [5, 0.2, 0.87],
      'Slow tide': [0.55, 0.7, 0.5],
    }, { release: 'Tail' }),
]

/** The device a control switches on. Shared controls such as release belong to no device. */
export function deviceOf(key: Parameter) {
  return devices.find(item => item.owns.includes(key))
}

export function isOn(item: Device, controls: Partial<Record<Parameter, unknown>>) {
  return item.owns.some(key => controls[key] !== undefined)
}

/** The preset matching these values, if any. */
export function presetOf(item: Device, values: number[]) {
  return Object.keys(item.presets).find(name => item.presets[name].every((value, i) => value === values[i]))
}
