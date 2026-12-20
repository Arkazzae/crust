import type { Parameter } from './read.ts'

export interface Instrument {
  key: string
  name: string
  synth: 'sbd' | 'sine' | 'triangle' | 'sawtooth' | 'square'
  /** The calls a new track starts with, in source order. */
  controls: Partial<Record<Parameter, number>>
}

const voice = (attack: number, decay: number, sustain: number, release: number, gain: number) =>
  ({ attack, decay, sustain, release, gain, pan: 0.5 })

// A new track starts with one of these sounds and eight empty bars.
export const instruments: Instrument[] = [
  { key: 'keys', name: 'Glass Keys', synth: 'triangle', controls: voice(0.003, 0.14, 0.56, 0.27, 0.54) },
  { key: 'bass', name: 'Sub Bass', synth: 'sine', controls: voice(0.009, 0.12, 0.8, 0.2, 0.77) },
  { key: 'kick', name: 'Pulse Drum', synth: 'sbd', controls: voice(0.001, 0.09, 0.04, 0.06, 0.36) },
  { key: 'pad', name: 'Cloud Pad', synth: 'sawtooth', controls: voice(0.16, 0.22, 0.42, 0.49, 0.21) },
  { key: 'pluck', name: 'Soft Pluck', synth: 'square', controls: voice(0.003, 0.07, 0.07, 0.09, 0.17) },
  { key: 'lead', name: 'Mono Lead', synth: 'sawtooth', controls: voice(0.022, 0.15, 0.25, 0.24, 0.29) },
]

export function instrument(key: string) {
  const found = instruments.find(item => item.key === key)
  if (!found) throw new RangeError('Choose an instrument from the Browser.')
  return found
}
