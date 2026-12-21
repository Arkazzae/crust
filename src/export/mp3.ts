import Mp3Worker from './mp3.worker.ts?worker'
import type { Mp3Request } from './mp3.worker.ts'
import type { Audio } from './wav.ts'

export const mp3Rates = [44100, 48000]

// The LGPL encoder loads in its own worker, only when someone exports an MP3.
export function encodeMp3(audio: Audio, kbps: number): Promise<Uint8Array<ArrayBuffer>> {
  const worker = new Mp3Worker()
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ data?: Uint8Array<ArrayBuffer>, error?: string }>) => {
      if (event.data.data) resolve(event.data.data)
      else reject(new Error(event.data.error ?? 'Could not encode MP3.'))
    }
    worker.onerror = event => reject(new Error(event.message || 'Could not start the MP3 encoder.'))
    const request: Mp3Request = { sampleRate: audio.sampleRate, channels: audio.channels, kbps }
    worker.postMessage(request)
  }).finally(() => worker.terminate())
}
