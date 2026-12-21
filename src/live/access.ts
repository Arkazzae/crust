import { readMessage, type Message } from './input.ts'

export type Connection = { names(): string[], close(): void }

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
 * Listen to every MIDI input, and to inputs plugged in later. Crust asks without system exclusive messages, so it
 * can read notes and controllers but never send a device anything. The time is the event's, from performance.now().
 */
export async function connectMidi(receive: (message: Message, time: number) => void, changed: () => void): Promise<Connection> {
  const access = await navigator.requestMIDIAccess({ sysex: false })
  const listen = () => {
    for (const input of access.inputs.values()) {
      input.onmidimessage = event => {
        const message = event.data && readMessage(event.data)
        if (message) receive(message, event.timeStamp)
      }
    }
  }
  listen()
  access.onstatechange = () => {
    listen()
    changed()
  }
  return {
    names: () => [...access.inputs.values()].filter(input => input.state === 'connected')
      .map(input => input.name?.trim() || 'MIDI input'),
    close() {
      access.onstatechange = null
      for (const input of access.inputs.values()) {
        input.onmidimessage = null
        void input.close().catch(() => {})
      }
    },
  }
}
