// Read a Standard MIDI File, format 0 or 1. The bytes come from the user, so every read is bounds-checked.

/** A note in ticks from the start of the file, with its MIDI channel (0–15), pitch and velocity. */
export type ParsedNote = { tick: number, duration: number, pitch: number, velocity: number, channel: number }
/** A track chunk. Format 0 keeps every channel in the one chunk. */
export type ParsedTrack = {
  name: string
  notes: ParsedNote[]
  /** The first program change on each channel. */
  programs: Map<number, number>
  /** Pitch bends, controllers, aftertouch and system exclusive messages that Crust leaves out. */
  ignored: number
}
export type ParsedMidi = {
  format: 0 | 1
  /** Ticks per quarter note. */
  division: number
  tempos: { tick: number, bpm: number }[]
  meters: { tick: number, numerator: number, denominator: number }[]
  tracks: ParsedTrack[]
}

export const midiLimits = { bytes: 1_000_000, tracks: 256, notes: 200_000 }

class Reader {
  bytes: Uint8Array
  offset: number
  end: number
  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    this.bytes = bytes
    this.offset = start
    this.end = end
  }

  get done() {
    return this.offset >= this.end
  }

  byte() {
    if (this.offset >= this.end) throw new RangeError('This MIDI file ends in the middle of an event.')
    return this.bytes[this.offset++]
  }

  skip(count: number) {
    if (count > this.end - this.offset) throw new RangeError('This MIDI file ends in the middle of an event.')
    this.offset += count
  }

  take(count: number) {
    const start = this.offset
    this.skip(count)
    return this.bytes.subarray(start, start + count)
  }

  text(count: number) {
    return new TextDecoder('latin1').decode(this.take(count))
  }

  // A variable-length quantity has at most four bytes.
  quantity() {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const byte = this.byte()
      value = value * 128 + (byte & 0x7f)
      if (!(byte & 0x80)) return value
    }
    throw new RangeError('This MIDI file has a number longer than four bytes.')
  }

  word(size: 2 | 4) {
    let value = 0
    for (let i = 0; i < size; i++) value = value * 256 + this.byte()
    return value
  }
}

// Names are usually UTF-8, and older files use Latin-1.
function name(data: Uint8Array) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    text = new TextDecoder('latin1').decode(data)
  }
  return text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
}

type Timing = Pick<ParsedMidi, 'tempos' | 'meters'>

function track(reader: Reader, notesSoFar: number, timing: Timing): ParsedTrack {
  const notes: ParsedNote[] = []
  const programs = new Map<number, number>()
  // Notes still sounding, by channel and pitch. Repeated note-ons close in the order they started.
  const open = new Map<number, { tick: number, velocity: number }[]>()
  let title = ''
  let ignored = 0
  let tick = 0
  let running = 0
  const close = (channel: number, pitch: number, at: number) => {
    const started = open.get(channel * 128 + pitch)?.shift()
    if (!started) return
    notes.push({ tick: started.tick, duration: at - started.tick, pitch, velocity: started.velocity, channel })
    if (notes.length + notesSoFar > midiLimits.notes) throw new RangeError('Choose a MIDI file with up to 200,000 notes.')
  }
  while (!reader.done) {
    tick += reader.quantity()
    let status = reader.bytes[reader.offset]
    if (status & 0x80) reader.offset++
    else if (running) status = running
    else throw new RangeError('This MIDI file has a data byte where an event should start.')
    if (status === 0xff) {
      running = 0
      const type = reader.byte()
      const data = reader.take(reader.quantity())
      if (type === 0x2f) break
      if (type === 0x03 && !title) title = name(data)
      else if (type === 0x51 && data.length >= 3) {
        const micros = data[0] * 65536 + data[1] * 256 + data[2]
        if (micros) timing.tempos.push({ tick, bpm: 60_000_000 / micros })
      } else if (type === 0x58 && data.length >= 2) {
        timing.meters.push({ tick, numerator: data[0], denominator: 2 ** Math.min(data[1], 6) })
      }
      continue
    }
    if (status === 0xf0 || status === 0xf7) {
      running = 0
      reader.skip(reader.quantity())
      ignored++
      continue
    }
    if (status >= 0xf0) throw new RangeError('This MIDI file has a system message inside a track.')
    running = status
    const kind = status & 0xf0
    const channel = status & 0x0f
    const first = reader.byte()
    const second = kind === 0xc0 || kind === 0xd0 ? 0 : reader.byte()
    if ((first | second) & 0x80) throw new RangeError('This MIDI file has a data byte above 127.')
    if (kind === 0x90 && second > 0) {
      const key = channel * 128 + first
      const list = open.get(key)
      if (list) list.push({ tick, velocity: second })
      else open.set(key, [{ tick, velocity: second }])
    } else if (kind === 0x80 || kind === 0x90) close(channel, first, tick)
    else if (kind === 0xc0) {
      if (!programs.has(channel)) programs.set(channel, first)
    } else ignored++
  }
  // A note without its note-off ends with the track.
  for (const [key, list] of open) for (let i = list.length; i > 0; i--) close(key >> 7, key & 127, tick)
  notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  return { name: title, notes, programs, ignored }
}

export function parseMidi(bytes: Uint8Array): ParsedMidi {
  if (bytes.length > midiLimits.bytes) throw new RangeError('Choose a MIDI file up to 1 MB.')
  const reader = new Reader(bytes)
  if (bytes.length < 14 || reader.text(4) !== 'MThd') throw new RangeError('Choose a Standard MIDI File (.mid).')
  const size = reader.word(4)
  if (size < 6) throw new RangeError('Choose a Standard MIDI File (.mid).')
  const format = reader.word(2)
  const count = reader.word(2)
  const division = reader.word(2)
  reader.skip(size - 6)
  if (format === 2) throw new RangeError('Crust cannot import MIDI format 2, which holds separate songs. Save it as format 1.')
  if (format !== 0 && format !== 1) throw new RangeError('Choose a Standard MIDI File (.mid).')
  if (division & 0x8000) throw new RangeError('Crust cannot import MIDI timed in SMPTE frames. Save it with beats.')
  if (!division) throw new RangeError('This MIDI file has no ticks per beat.')
  const tracks: ParsedTrack[] = []
  const timing: Timing = { tempos: [], meters: [] }
  let notes = 0
  while (!reader.done && tracks.length < Math.min(count, midiLimits.tracks)) {
    const type = reader.text(4)
    const length = reader.word(4)
    if (length > reader.end - reader.offset) throw new RangeError('This MIDI file is cut short.')
    const start = reader.offset
    reader.skip(length)
    if (type !== 'MTrk') continue
    const parsed = track(new Reader(bytes, start, start + length), notes, timing)
    notes += parsed.notes.length
    tracks.push(parsed)
  }
  if (!tracks.length) throw new RangeError('This MIDI file has no tracks.')
  timing.tempos.sort((a, b) => a.tick - b.tick)
  timing.meters.sort((a, b) => a.tick - b.tick)
  return { format, division, ...timing, tracks }
}
