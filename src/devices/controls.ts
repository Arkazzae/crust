import { roomRest } from '../project/orbits.ts'
import { ranges, type Parameter } from '../project/read.ts'

export type Unit = 'percent' | 'hz' | 'ms' | 'q' | 'bit' | 'st' | 'db' | 'pan' | 'oct' | 'times' | 'ratio' | 'voices' | 'threshold' | 'orbit'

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
  /**
   * What SuperDough plays without the call. The dial shows it, and a preset or a device that is switched on
   * leaves the call out at this value.
   */
  rest?: number
  /** The value that leaves its device or Nova's module out of the sound while the call stays, for bars where it is off. */
  off?: number
}

const table: Control[] = [
  // An own sample
  { key: 'begin', label: 'Start', min: 0, max: 1, digits: 3, scale: 'linear', unit: 'percent' },
  { key: 'end', label: 'End', min: 0, max: 1, digits: 3, scale: 'linear', unit: 'percent' },
  { key: 'speed', label: 'Speed', min: 0.01, max: 16, digits: 6, scale: 'log', unit: 'times' },
  { key: 'delay', label: 'Echo', min: 0, max: 0.8, digits: 3, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'delaytime', label: 'Time', min: 0.05, max: 0.8, digits: 3, scale: 'linear', unit: 'ms' },
  // SuperDough drops the whole echo at no feedback, so the dial ends just above it.
  { key: 'delayfeedback', label: 'Repeats', min: 0.05, max: 0.95, digits: 2, scale: 'linear', unit: 'percent', rest: 0.5 },
  { key: 'room', label: 'Space', min: 0, max: 0.95, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'roomsize', label: 'Size', min: 0.2, max: 10, digits: 1, scale: 'log', unit: 'ms', rest: roomRest },
  { key: 'lpf', label: 'Cutoff', min: 160, max: 16000, digits: 0, scale: 'log', unit: 'hz', off: 20000 },
  { key: 'lpq', label: 'Resonance', min: 0, max: 12, digits: 1, scale: 'linear', unit: 'q', off: 0 },
  { key: 'hpf', label: 'Low cut', min: 20, max: 1200, digits: 0, scale: 'log', unit: 'hz', off: 10 },
  { key: 'distort', label: 'Drive', min: 0, max: 1, digits: 3, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'crush', label: 'Bits', min: 3, max: 16, digits: 0, scale: 'linear', unit: 'bit', off: 16 },
  { key: 'postgain', label: 'Level', min: 0, max: 1.3, digits: 2, scale: 'linear', unit: 'percent', off: 1 },
  { key: 'vib', label: 'Rate', min: 0, max: 12, digits: 2, scale: 'linear', unit: 'hz', off: 0 },
  { key: 'vibmod', label: 'Depth', min: 0, max: 0.8, digits: 2, scale: 'linear', unit: 'st' },
  { key: 'gain', label: 'Volume', min: 0, max: 1.5, digits: 2, scale: 'linear', unit: 'db' },
  { key: 'pan', label: 'Pan', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'pan' },
  { key: 'orbit', label: 'Bus', min: 0, max: 15, digits: 0, scale: 'linear', unit: 'orbit' },
  // Envelope times read best on a log scale. Orbit shows release as its Tail.
  { key: 'attack', label: 'Attack', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'decay', label: 'Decay', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'sustain', label: 'Sustain', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent' },
  { key: 'release', label: 'Release', min: 0.001, max: 3, digits: 3, scale: 'log', unit: 'ms' },
  // Nova
  { key: 'unison', label: 'Voices', min: 1, max: 16, digits: 0, scale: 'linear', unit: 'voices', off: 5 },
  { key: 'detune', label: 'Detune', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'st', off: 0.18 },
  { key: 'spread', label: 'Spread', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0.6 },
  { key: 'pw', label: 'Width', min: 0.02, max: 0.98, digits: 2, scale: 'linear', unit: 'percent', off: 0.5 },
  { key: 'pwrate', label: 'Rate', min: 0, max: 10, digits: 2, scale: 'linear', unit: 'hz' },
  { key: 'pwsweep', label: 'Sweep', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'fm', label: 'Amount', min: 0, max: 16, digits: 2, scale: 'linear', unit: 'times', off: 0 },
  { key: 'fmh', label: 'Ratio', min: 0.25, max: 8, digits: 2, scale: 'log', unit: 'times' },
  { key: 'fmdecay', label: 'Decay', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'lpenv', label: 'Amount', min: 0, max: 8, digits: 1, scale: 'linear', unit: 'oct', off: 0 },
  { key: 'lpattack', label: 'Attack', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'lpdecay', label: 'Decay', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'lprate', label: 'Rate', min: 0.05, max: 20, digits: 2, scale: 'log', unit: 'hz' },
  { key: 'lpdepth', label: 'Depth', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'penv', label: 'Amount', min: -24, max: 24, digits: 1, scale: 'linear', unit: 'st', off: 0 },
  { key: 'pattack', label: 'Attack', min: 0.001, max: 1, digits: 3, scale: 'log', unit: 'ms' },
  { key: 'pdecay', label: 'Decay', min: 0.001, max: 2, digits: 3, scale: 'log', unit: 'ms' },
  // Halo, Tide and Press
  { key: 'phaser', label: 'Rate', min: 0.05, max: 8, digits: 2, scale: 'log', unit: 'hz' },
  { key: 'phaserdepth', label: 'Depth', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'phasercenter', label: 'Center', min: 200, max: 6000, digits: 0, scale: 'log', unit: 'hz' },
  { key: 'tremolo', label: 'Rate', min: 0.1, max: 16, digits: 2, scale: 'log', unit: 'hz' },
  { key: 'tremolodepth', label: 'Depth', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'compressor', label: 'Threshold', min: -48, max: 0, digits: 1, scale: 'linear', unit: 'threshold', off: 0 },
  { key: 'compressorRatio', label: 'Ratio', min: 1, max: 20, digits: 1, scale: 'log', unit: 'ratio', off: 1 },
  { key: 'compressorRelease', label: 'Release', min: 0.01, max: 1, digits: 3, scale: 'log', unit: 'ms' },
  // Sway. The LFO moves the center by half the depth each way.
  { key: 'bpf', label: 'Center', min: 160, max: 8000, digits: 0, scale: 'log', unit: 'hz' },
  { key: 'bpq', label: 'Focus', min: 0.5, max: 12, digits: 1, scale: 'log', unit: 'q', off: 0 },
  { key: 'bprate', label: 'Rate', min: 0.05, max: 12, digits: 2, scale: 'log', unit: 'hz' },
  { key: 'bpdepth', label: 'Depth', min: 0, max: 1.6, digits: 2, scale: 'linear', unit: 'percent' },
  // Pump
  { key: 'duckorbit', label: 'Target', min: 0, max: 15, digits: 0, scale: 'linear', unit: 'orbit' },
  { key: 'duckdepth', label: 'Depth', min: 0, max: 1, digits: 2, scale: 'linear', unit: 'percent', off: 0 },
  { key: 'duckonset', label: 'Dip', min: 0, max: 0.1, digits: 3, scale: 'linear', unit: 'ms' },
  { key: 'duckattack', label: 'Recover', min: 0.01, max: 1, digits: 3, scale: 'log', unit: 'ms' },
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
  if (value === item.off) return
  if (!Number.isFinite(value) || value < item.min || value > item.max || (whole && !Number.isInteger(value))) {
    throw new RangeError(`Use ${whole ? 'a whole number' : 'a number'} from ${item.min} to ${item.max} for ${item.label}.`)
  }
}

export function reading(item: Control, value: number) {
  switch (item.unit) {
    case 'hz': return value + ' Hz'
    case 'ms': return value >= 1 ? Number(value.toFixed(2)) + ' s' : Math.round(value * 1000) + ' ms'
    case 'db': return value > 0 ? (20 * Math.log10(value)).toFixed(1) + ' dB' : '−∞ dB'
    case 'pan': return value === 0.5 ? 'C' : Math.round(Math.abs(value - 0.5) * 200) + (value > 0.5 ? ' R' : ' L')
    case 'q': return value + ' Q'
    case 'bit': return value + ' bit'
    case 'st': return value + ' st'
    case 'oct': return value + ' oct'
    case 'times': return '×' + value
    case 'ratio': return value + ':1'
    case 'voices': return String(value)
    case 'threshold': return value + ' dB'
    case 'orbit': return 'Bus ' + value
    default: return Math.round(value * 100) + '%'
  }
}
