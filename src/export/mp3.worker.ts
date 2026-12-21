import { Mp3Encoder } from '@breezystack/lamejs'
import { quantize } from './wav.ts'

export type Mp3Request = { sampleRate: number, channels: Float32Array[], kbps: number }

// LAME runs here so a long encode never blocks the page.
self.onmessage = (event: MessageEvent<Mp3Request>) => {
  try {
    const { sampleRate, channels, kbps } = event.data
    const samples = channels.map(channel => Int16Array.from(quantize(channel, 16)))
    const encoder = new Mp3Encoder(samples.length, sampleRate, kbps)
    const parts: Uint8Array[] = []
    const step = 1152 * 8
    for (let start = 0; start < samples[0].length; start += step) {
      const [left, right] = samples.map(channel => channel.subarray(start, start + step))
      parts.push(encoder.encodeBuffer(left, right))
    }
    parts.push(encoder.flush())
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of parts) {
      out.set(part, at)
      at += part.length
    }
    self.postMessage({ data: out }, { transfer: [out.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not encode MP3.' })
  }
}
