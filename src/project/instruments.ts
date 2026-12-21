import { control, format } from '../devices/controls.ts'
import type { Preset } from '../devices/devices.ts'
import type { Parameter } from './read.ts'

/** A track template. Its controls have the same shape as a device preset. */
export interface Instrument {
  key: string
  name: string
  /** A local synth, or a sampled instrument that loads over the network. */
  synth: string
  /** The calls a new track starts with: the envelope, the level, then anything else in this order. */
  controls: Omit<Preset, 'sound'>
}

export const envelope: Parameter[] = ['attack', 'decay', 'sustain', 'release']

/**
 * The attack, decay, sustain and release SuperDough plays for a track's envelope calls, worked out as its
 * getADSRValues does. With no calls a synth and a sample have different defaults. With some calls the rest follow
 * from them: a decay without a sustain, for one, decays to silence.
 */
export function playedEnvelope(calls: readonly (number | undefined)[], sampled: boolean): [number, number, number, number] {
  const [a, d, s, r] = calls
  if (a === undefined && d === undefined && s === undefined && r === undefined) {
    return sampled ? [0.001, 0.001, 1, 0.01] : [0.001, 0.05, 0.6, 0.01]
  }
  const sustain = s ?? ((a !== undefined && d === undefined) || (a === undefined && d === undefined) ? 1 : 0.001)
  return [Math.max(a ?? 0, 0.001), Math.max(d ?? 0, 0.001), Math.min(sustain, 1), Math.max(r ?? 0, 0.01)]
}
export const level: Parameter[] = ['gain', 'pan']

const voice = (attack: number, decay: number, sustain: number, release: number, gain: number) =>
  ({ attack, decay, sustain, release, gain, pan: 0.5 })

// A new track starts with one of these sounds and an empty bar for each bar of the project.
export const instruments: Instrument[] = [
  { key: 'keys', name: 'Glass Keys', synth: 'triangle', controls: voice(0.003, 0.14, 0.56, 0.27, 0.54) },
  { key: 'bass', name: 'Sub Bass', synth: 'sine', controls: voice(0.009, 0.12, 0.8, 0.2, 0.77) },
  { key: 'kick', name: 'Pulse Drum', synth: 'sbd', controls: voice(0.001, 0.09, 0.04, 0.06, 0.36) },
  { key: 'pad', name: 'Cloud Pad', synth: 'sawtooth', controls: voice(0.16, 0.22, 0.42, 0.49, 0.21) },
  { key: 'pluck', name: 'Soft Pluck', synth: 'square', controls: voice(0.003, 0.07, 0.07, 0.09, 0.17) },
  { key: 'lead', name: 'Mono Lead', synth: 'sawtooth', controls: voice(0.022, 0.15, 0.25, 0.24, 0.29) },
  { key: 'saw', name: 'Hyper Saw', synth: 'supersaw',
    controls: { ...voice(0.01, 0.3, 0.6, 0.35, 0.3), unison: 7, detune: 0.3, spread: 0.85 } },
  { key: 'bell', name: 'FM Bell', synth: 'sine',
    controls: { ...voice(0.002, 0.6, 0.1, 0.8, 0.36), fm: 3.5, fmh: 3.5, fmdecay: 0.6 } },
  { key: 'pulse', name: 'Pulse Bass', synth: 'pulse',
    controls: { ...voice(0.005, 0.2, 0.5, 0.12, 0.45), pw: 0.3, pwrate: 0.3, pwsweep: 0.2 } },
  { key: 'hat', name: 'Noise Hat', synth: 'white', controls: { ...voice(0.001, 0.04, 0, 0.03, 0.2), hpf: 7000 } },
  // Sampled instruments hold their recording while the note lasts, then fade over the release.
  { key: 'piano', name: 'Grand Piano', synth: 'piano', controls: voice(0.001, 0.1, 1, 0.6, 0.6) },
  { key: 'marimba', name: 'Marimba', synth: 'marimba', controls: voice(0.001, 0.1, 1, 0.4, 0.7) },
  { key: 'vibraphone', name: 'Vibraphone', synth: 'vibraphone', controls: voice(0.001, 0.1, 1, 0.8, 0.6) },
  { key: 'kalimba', name: 'Kalimba', synth: 'kalimba', controls: voice(0.001, 0.1, 1, 0.5, 0.7) },
  { key: 'bassdrum', name: 'Bass Drum', synth: 'bassdrum1', controls: voice(0.001, 0.1, 1, 0.3, 0.8) },
  { key: 'snare', name: 'Snare Drum', synth: 'snare_modern', controls: voice(0.001, 0.1, 1, 0.3, 0.6) },
  { key: 'hihat', name: 'Hi-hat', synth: 'hihat', controls: voice(0.001, 0.05, 1, 0.1, 0.5) },
  { key: 'clap', name: 'Clap', synth: 'clap', controls: voice(0.001, 0.1, 1, 0.2, 0.6) },
]

export type TrackText = {
  name: string
  /** The note pattern, without quotes. */
  notes: string
  orbit: number
  indent: string
  eol: string
  /** A whole .velocity() call, when some note is softer than 1. */
  velocity?: string
  /** A level other than the instrument's. */
  gain?: number
}

// A track made from an instrument: its name comment, then the envelope, the level and anything
// else on lines of their own, as Studio writes a new track.
export function trackText(kind: Instrument, { name, notes, orbit, indent, eol, velocity = '', gain }: TrackText) {
  const values = { ...kind.controls, ...gain === undefined ? {} : { gain } }
  const calls = (keys: Parameter[]) => keys.map(key => `.${key}(${format(control(key), values[key]!)})`).join('')
  const extra = (Object.keys(kind.controls) as Parameter[]).filter(key => !envelope.includes(key) && !level.includes(key))
  return `// ${name}${eol}${indent}note("${notes}")${velocity}.s("${kind.synth}")`
    + `${eol}${indent}  ${calls(envelope)}`
    + `${eol}${indent}  ${calls(level)}.orbit(${orbit})`
    + (extra.length ? `${eol}${indent}  ${calls(extra)}` : '')
}

export function instrument(key: string) {
  const found = instruments.find(item => item.key === key)
  if (!found) throw new RangeError('Choose an instrument from the Browser.')
  return found
}

/** A name for a track playing an own sample: kick_01 becomes Kick 01. */
export function sampleTrackName(sample: string) {
  const words = sample.replace(/_+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * A track for an own sample: no envelope, so each note plays the recording from start to end as the Strudel REPL
 * plays it. A base note other than the drum note is written as .speed(), which keeps the sample in tune.
 */
export function sampleTrackText(sample: string, { name, notes, orbit, indent, eol, speed }:
  Omit<TrackText, 'velocity' | 'gain'> & { speed?: number }) {
  const values = { gain: 0.8, pan: 0.5 }
  const calls = level.map(key => `.${key}(${format(control(key), values[key as 'gain' | 'pan'])})`).join('')
  return `// ${name}${eol}${indent}note("${notes}").s("${sample}")`
    + `${eol}${indent}  ${calls}.orbit(${orbit})`
    + (speed === undefined ? '' : `${eol}${indent}  .speed(${format(control('speed'), speed)})`)
}
