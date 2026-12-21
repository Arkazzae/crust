// Standard MIDI File, format 1: a tempo track followed by one track per Crust track.

/** Start and duration in quarter notes. Pitch and velocity are MIDI values. */
export type MidiNote = { start: number, duration: number, pitch: number, velocity: number }
export type MidiTrack = { name: string, channel: number, notes: MidiNote[] }

export const ppq = 480

function quantity(value: number) {
  const bytes = [value & 0x7f]
  for (value >>>= 7; value; value >>>= 7) bytes.unshift(0x80 | (value & 0x7f))
  return bytes
}

function text(type: number, value: string) {
  const bytes = [...new TextEncoder().encode(value)]
  return [0xff, type, ...quantity(bytes.length), ...bytes]
}

function chunk(type: string, body: number[]) {
  const size = body.length
  return [...type].map(c => c.charCodeAt(0))
    .concat([size >>> 24, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff], body)
}

type Event = { tick: number, order: number, bytes: number[] }

function track(name: string, events: Event[]) {
  const body = [0, ...text(0x03, name)]
  let last = 0
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  for (const event of events) {
    body.push(...quantity(event.tick - last), ...event.bytes)
    last = event.tick
  }
  body.push(0, 0xff, 0x2f, 0)
  return chunk('MTrk', body)
}

export function encodeMidi(title: string, bpm: number, tracks: MidiTrack[]): Uint8Array<ArrayBuffer> {
  if (tracks.length > 15) throw new RangeError('Use at most 15 tracks.')
  const tempo = Math.round(60_000_000 / bpm)
  const conductor = track(title, [
    { tick: 0, order: 0, bytes: [0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 0xff, tempo & 0xff] },
    { tick: 0, order: 0, bytes: [0xff, 0x58, 4, 4, 2, 24, 8] },
  ])
  const body = tracks.map(item => {
    const channel = item.channel & 0x0f
    const events: Event[] = []
    for (const note of item.notes) {
      const pitch = Math.max(0, Math.min(127, Math.round(note.pitch)))
      const velocity = Math.max(1, Math.min(127, Math.round(note.velocity)))
      const on = Math.max(0, Math.round(note.start * ppq))
      const off = Math.max(on + 1, Math.round((note.start + note.duration) * ppq))
      // Note-offs sort before note-ons on the same tick, so repeated pitches retrigger.
      events.push({ tick: on, order: 1, bytes: [0x90 | channel, pitch, velocity] })
      events.push({ tick: off, order: 0, bytes: [0x80 | channel, pitch, 0] })
    }
    return track(item.name, events)
  })
  const header = chunk('MThd', [0, 1, 0, tracks.length + 1, ppq >> 8, ppq & 0xff])
  return new Uint8Array([...header, ...conductor, ...body.flat()])
}
