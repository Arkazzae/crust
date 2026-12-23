import { loadBuffer, samples } from '@strudel/webaudio'

// Each file decodes once, in a context of its own, so it outlasts the live context an export closes.
let decoder: OfflineAudioContext | undefined
// A local URL for each stored file, by hash, and the hash each name plays now.
const urls = new Map<string, Promise<string>>()
const playing = new Map<string, string>()

export interface Decoded {
  seconds: number
  channels: number
}

/** Decode a file to check it and measure it. Nothing is registered. */
export async function measure(blob: Blob): Promise<Decoded> {
  const context = new OfflineAudioContext(1, 1, 48000)
  let buffer: AudioBuffer
  try {
    buffer = await context.decodeAudioData(await blob.arrayBuffer())
  } catch {
    throw new Error('This browser cannot decode the file. Try a WAV, FLAC, MP3 or Ogg file.')
  }
  if (!buffer.length) throw new Error('The file holds no sound.')
  return { seconds: buffer.duration, channels: buffer.numberOfChannels }
}

/** Make a stored file playable as a sound name, the way the Strudel REPL plays a folder it imports. */
export async function registerOwn(name: string, hash: string, blob: Blob) {
  let url = urls.get(hash)
  if (!url) {
    url = (async () => {
      const local = URL.createObjectURL(blob)
      decoder ??= new OfflineAudioContext(2, 1, 48000)
      try {
        await loadBuffer(local, decoder, name)
      } catch (error) {
        URL.revokeObjectURL(local)
        throw error
      }
      return local
    })()
    urls.set(hash, url)
    url.catch(() => urls.delete(hash))
  }
  const local = await url
  if (playing.get(name) === hash) return
  await samples({ [name]: [local] }, '')
  playing.set(name, hash)
}

/** Whether a name plays this file now. Another project may have used the same name for another file. */
export function playsOwn(name: string, hash: string | undefined) {
  return hash !== undefined && playing.get(name) === hash
}

/** The local URL of the file a name plays. */
export async function ownUrl(name: string) {
  return urls.get(playing.get(name) ?? '')
}
