import { muxOpus, opusHead, type Packet } from './ogg.ts'
import { frames, type Audio } from './wav.ts'

// Opus needs 48 kHz input. The browser's WebCodecs encoder does the work.
export const opusRate = 48000

export async function canEncodeOpus() {
  if (typeof AudioEncoder === 'undefined') return false
  try {
    const { supported } = await AudioEncoder.isConfigSupported({
      codec: 'opus', sampleRate: opusRate, numberOfChannels: 2, bitrate: 160_000,
    })
    return !!supported
  } catch {
    return false
  }
}

export async function encodeOpus(audio: Audio, bitrate: number): Promise<Uint8Array<ArrayBuffer>> {
  if (audio.sampleRate !== opusRate) throw new RangeError('Render Opus at 48 kHz.')
  const count = audio.channels.length
  const packets: Packet[] = []
  let head: Uint8Array | undefined
  let failure: unknown
  const encoder = new AudioEncoder({
    output(chunk, metadata) {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      packets.push({ data, samples: Math.round((chunk.duration ?? 20_000) * opusRate / 1e6) })
      const description = metadata?.decoderConfig?.description
      if (description && !head) {
        const bytes = ArrayBuffer.isView(description)
          ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
          : new Uint8Array(description)
        if (new TextDecoder().decode(bytes.subarray(0, 8)) === 'OpusHead') head = bytes.slice()
      }
    },
    error(error) { failure = error },
  })
  encoder.configure({ codec: 'opus', sampleRate: opusRate, numberOfChannels: count, bitrate })
  const length = frames(audio)
  const step = opusRate / 10
  for (let start = 0; start < length; start += step) {
    const size = Math.min(step, length - start)
    const data = new Float32Array(size * count)
    audio.channels.forEach((channel, i) => data.set(channel.subarray(start, start + size), i * size))
    const block = new AudioData({
      format: 'f32-planar', sampleRate: opusRate, numberOfFrames: size, numberOfChannels: count,
      timestamp: Math.round(start * 1e6 / opusRate), data,
    })
    encoder.encode(block)
    block.close()
  }
  await encoder.flush()
  encoder.close()
  if (failure) throw failure
  // libopus looks ahead 312 samples at 48 kHz when the encoder does not report its header.
  return muxOpus(head ?? opusHead(count, 312, opusRate), packets, length)
}
