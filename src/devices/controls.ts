import { ranges, type Parameter } from '../project/read.ts'

export type Unit = 'percent' | 'hz' | 'ms' | 'q' | 'bit' | 'st'

/** One Strudel control as Studio edits it. The reader may accept a wider range. */
export interface Control {
  key: Parameter
  label: string
  min: number
  max: number
  /** Decimal places written to the source. */
  digits: number
  scale: 'linear' | 'log'
  unit: Unit
}

const table: Control[] = [
  { key: 'delay', label: 'Echo', min: 0, max: 0.8, digits: 3, scale: 'linear', unit: 'percent' },
  { key: 'delaytime', label: 'Time', min: 0.05, max: 0.8, digits: 3, scale: 'linear', unit: 'ms' },
  { key: 'room', label: 'Space', min: 0, max: 0.95, digits: 2, scale: 'linear', unit: 'percent' },
  { key: 'lpf', label: 'Cutoff', min: 160, max: 16000, digits: 0, scale: 'log', unit: 'hz' },
  { key: 'lpq', label: 'Resonance', min: 0, max: 12, digits: 1, scale: 'linear', unit: 'q' },
  { key: 'hpf', label: 'Low cut', min: 20, max: 1200, digits: 0, scale: 'log', unit: 'hz' },
  { key: 'distort', label: 'Drive', min: 0, max: 1, digits: 3, scale: 'linear', unit: 'percent' },
  { key: 'crush', label: 'Bits', min: 3, max: 16, digits: 0, scale: 'linear', unit: 'bit' },
  { key: 'postgain', label: 'Level', min: 0, max: 1.3, digits: 2, scale: 'linear', unit: 'percent' },
  { key: 'vib', label: 'Rate', min: 0, max: 12, digits: 2, scale: 'linear', unit: 'hz' },
  { key: 'vibmod', label: 'Depth', min: 0, max: 0.8, digits: 2, scale: 'linear', unit: 'st' },
  { key: 'release', label: 'Tail', min: 0.03, max: 1.45, digits: 2, scale: 'linear', unit: 'ms' },
]

for (const control of table) {
  const [low, high] = ranges[control.key]
  if (control.min < low || control.max > high) throw new Error(`The ${control.key} dial exceeds what the reader accepts.`)
}

export const controls = new Map(table.map(control => [control.key, control]))

export function control(key: Parameter) {
  const found = controls.get(key)
  if (!found) throw new RangeError(`Studio has no control for .${key}().`)
  return found
}

/** The position of a value on its dial, from 0 to 1. Values outside the dial stay as they are. */
export function fraction(item: Control, value: number) {
  const part = item.scale === 'log'
    ? Math.log(value / item.min) / Math.log(item.max / item.min)
    : (value - item.min) / (item.max - item.min)
  return Math.max(0, Math.min(1, part))
}

export function fromFraction(item: Control, part: number) {
  const limited = Math.max(0, Math.min(1, part))
  const value = item.scale === 'log'
    ? item.min * (item.max / item.min) ** limited
    : item.min + (item.max - item.min) * limited
  return quantize(item, value)
}

export function quantize(item: Control, value: number) {
  return Number(value.toFixed(item.digits)) + 0
}

/** The text written between the parentheses. A drag never writes 0.30000000000000004. */
export function format(item: Control, value: number) {
  return String(quantize(item, value))
}

export function validate(item: Control, value: number) {
  const whole = item.digits === 0
  if (!Number.isFinite(value) || value < item.min || value > item.max || (whole && !Number.isInteger(value))) {
    throw new RangeError(`Use ${whole ? 'a whole number' : 'a number'} from ${item.min} to ${item.max} for ${item.label}.`)
  }
}

export function reading(item: Control, value: number) {
  switch (item.unit) {
    case 'hz': return value + ' Hz'
    case 'ms': return Math.round(value * 1000) + ' ms'
    case 'q': return value + ' Q'
    case 'bit': return value + ' bit'
    case 'st': return value + ' st'
    default: return Math.round(value * 100) + '%'
  }
}
