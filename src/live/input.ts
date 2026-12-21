import { highest, lowest } from '../project/grid.ts'

/** A MIDI message Crust acts on. Channels count from 1, as devices show them. */
export type Message =
  | { kind: 'on', channel: number, note: number, velocity: number }
  | { kind: 'off', channel: number, note: number }
  | { kind: 'cc', channel: number, control: number, value: number }
  | { kind: 'program', channel: number, program: number }

/** Read one channel message. A note-on at velocity 0 is a note-off, as the MIDI standard says. */
export function readMessage(data: ArrayLike<number>): Message | undefined {
  const status = data[0] ?? 0
  const [a, b] = [data[1] ?? 0, data[2] ?? 0]
  if (status < 0x80 || status >= 0xf0 || a > 127 || b > 127) return undefined
  const type = status & 0xf0
  const channel = (status & 0x0f) + 1
  if (type === 0x90 && b > 0) return { kind: 'on', channel, note: a, velocity: b }
  if (type === 0x80 || type === 0x90) return { kind: 'off', channel, note: a }
  if (type === 0xb0) return { kind: 'cc', channel, control: a, value: b }
  if (type === 0xc0) return { kind: 'program', channel, program: a }
  return undefined
}

/**
 * The notes a step-grid track can hold, c1 to b7, as MIDI numbers. Others stay silent, so what plays live is what a
 * recording can keep.
 */
export const noteRange = { low: lowest, high: highest } as const
export const inRange = (note: number) => Number.isInteger(note) && note >= noteRange.low && note <= noteRange.high

/** Controllers with a fixed meaning. */
export const sustainPedal = 64
export const allOff = [120, 123]
/** Bank select, the sustain pedal and the channel mode messages keep their meaning, so MIDI learn skips them. */
export const learnable = (control: number) => ![0, 32, sustainPedal].includes(control) && control < 120

// The computer keyboard plays a piano laid out on two rows, the way most music software does: the middle row holds
// the white keys from A, the row above the black keys between them. Keys go by position, so any layout works.
const keys = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK',
  'KeyO', 'KeyL', 'KeyP', 'Semicolon', 'Quote']

/** Whether a key plays a note. */
export const isNoteKey = (code: string) => keys.includes(code)

/** The MIDI note a key plays with A on c of this octave, or undefined for other keys and notes out of range. */
export function keyNote(code: string, octave: number) {
  const index = keys.indexOf(code)
  const note = (octave + 1) * 12 + index
  return index < 0 || !inRange(note) ? undefined : note
}

// A starts c of an octave, and the last key, Quote, plays the f above the next c.
const span = keys.length - 1
/** The octaves A can start, so that every key plays a note in range. */
export const octaves = { min: Math.ceil(lowest / 12) - 1, max: Math.floor((highest - span) / 12) - 1 } as const
/** The octave A starts: c4 for an instrument, c2 for drums, where a drum sample plays at its own pitch. */
export const homeOctave = (hit: boolean) => hit ? 2 : 4
/** The velocities C and V step through on the computer keyboard, and the one it starts with. */
export const keyVelocities = [40, 64, 90, 110, 127] as const
export const homeVelocity = 2
