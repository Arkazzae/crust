/** Planar audio: one Float32Array per channel, all the same length. */
export type Audio = { sampleRate: number, channels: Float32Array[] }
export type Depth = 16 | 24 | 32

export function frames(audio: Audio) {
  return audio.channels[0]?.length ?? 0
}

export function peak(audio: Audio) {
  let value = 0
  for (const channel of audio.channels) {
    for (const sample of channel) value = Math.max(value, Math.abs(sample))
  }
  return value
}

/** Scale every channel so the loudest sample reaches the target. Silence stays silent. */
export function normalize(audio: Audio, target = 10 ** (-1 / 20)): Audio {
  const top = peak(audio)
  if (!top) return audio
  const scale = target / top
  return { ...audio, channels: audio.channels.map(channel => channel.map(sample => sample * scale)) }
}

/** Signed integer samples at the given depth, clipped to full scale. */
export function quantize(channel: Float32Array, depth: 16 | 24) {
  const top = 2 ** (depth - 1)
  const out = new Int32Array(channel.length)
  for (let i = 0; i < channel.length; i++) {
    const value = Math.round(channel[i] * top)
    out[i] = Math.max(-top, Math.min(top - 1, Number.isFinite(value) ? value : 0))
  }
  return out
}

function ascii(view: DataView, at: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i))
}

// RIFF WAVE with PCM for 16 and 24 bits and IEEE float for 32 bits.
export function encodeWav(audio: Audio, depth: Depth): Uint8Array<ArrayBuffer> {
  const count = audio.channels.length
  const length = frames(audio)
  const bytes = depth / 8
  const float = depth === 32
  const format = float ? 18 : 16
  const fact = float ? 12 : 0
  const data = length * count * bytes
  if (44 + format - 16 + fact + data > 0xffffffff) throw new RangeError('The file would be larger than 4 GB.')
  const out = new Uint8Array(28 + format + fact + data)
  const view = new DataView(out.buffer)
  ascii(view, 0, 'RIFF')
  view.setUint32(4, out.length - 8, true)
  ascii(view, 8, 'WAVE')
  ascii(view, 12, 'fmt ')
  view.setUint32(16, format, true)
  view.setUint16(20, float ? 3 : 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, audio.sampleRate, true)
  view.setUint32(28, audio.sampleRate * count * bytes, true)
  view.setUint16(32, count * bytes, true)
  view.setUint16(34, depth, true)
  let at = 36
  if (float) {
    view.setUint16(at, 0, true)
    at += 2
    ascii(view, at, 'fact')
    view.setUint32(at + 4, 4, true)
    view.setUint32(at + 8, length, true)
    at += 12
  }
  ascii(view, at, 'data')
  view.setUint32(at + 4, data, true)
  at += 8
  if (float) {
    for (let i = 0; i < length; i++) {
      for (const channel of audio.channels) {
        view.setFloat32(at, channel[i], true)
        at += 4
      }
    }
    return out
  }
  const samples = audio.channels.map(channel => quantize(channel, depth))
  for (let i = 0; i < length; i++) {
    for (const channel of samples) {
      const value = channel[i]
      if (depth === 16) view.setInt16(at, value, true)
      else {
        view.setUint8(at, value & 0xff)
        view.setUint8(at + 1, (value >> 8) & 0xff)
        view.setUint8(at + 2, (value >> 16) & 0xff)
      }
      at += bytes
    }
  }
  return out
}
