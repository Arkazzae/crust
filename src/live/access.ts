import { readMessage, type Message } from './input.ts'

export type Input = { id: string, name: string }
export type Connection = {
  /** Every connected input. */
  inputs(): Input[]
  /** The inputs Crust listens to. */
  heard(): Input[]
  /** Listen to one input, or to every input when there is none. */
  choose(input: Input | undefined): void
  close(): void
}

/** Whether this browser has Web MIDI at all. Safari has none. */
export const hasMidi = () => typeof navigator.requestMIDIAccess === 'function'

/** The reason MIDI access failed, in words for the person playing. */
export function midiProblem(error: unknown) {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'SecurityError' || name === 'NotAllowedError') {
    return 'This browser blocked MIDI for Crust. Allow MIDI devices in the site settings, then connect again.'
  }
  return 'Crust could not open MIDI devices. Check the connection, then connect again.'
}

/**
 * The inputs to listen to: all of them, or the chosen one. A device can come back with another id, after a restart
 * or on another port, so a chosen input that is missing by id is found again by its name.
 */
export function heardInputs(inputs: Input[], chosen: Input | undefined) {
  if (!chosen) return inputs
  const same = inputs.filter(input => input.id === chosen.id)
  return same.length ? same : inputs.filter(input => input.name === chosen.name).slice(0, 1)
}

/**
 * Listen to MIDI inputs, also those plugged in later: every input, or the one chosen. Crust asks without system
 * exclusive messages, so it can read notes and controllers but never send a device anything. The time is the
 * event's, from performance.now().
 */
export async function connectMidi(
  receive: (message: Message, time: number) => void,
  changed: () => void,
  chosen?: Input,
): Promise<Connection> {
  const access = await navigator.requestMIDIAccess({ sysex: false })
  let only = chosen
  const inputs = () => [...access.inputs.values()].filter(input => input.state === 'connected')
    .map(input => ({ id: input.id, name: input.name?.trim() || 'MIDI input' }))
  const heard = () => heardInputs(inputs(), only)
  const listen = () => {
    const ids = new Set(heard().map(input => input.id))
    for (const input of access.inputs.values()) {
      input.onmidimessage = ids.has(input.id)
        ? event => {
          const message = event.data && readMessage(event.data)
          if (message) receive(message, event.timeStamp)
        }
        : null
    }
  }
  listen()
  access.onstatechange = () => {
    listen()
    changed()
  }
  return {
    inputs,
    heard,
    choose(input) {
      only = input
      listen()
    },
    close() {
      access.onstatechange = null
      for (const input of access.inputs.values()) {
        input.onmidimessage = null
        void input.close().catch(() => {})
      }
    },
  }
}
