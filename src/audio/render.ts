import type { Pattern } from '@strudel/core'
import {
  initAudio, registerSynthSounds, resetGlobalEffects, setAudioContext, setSuperdoughAudioController, superdough,
} from '@strudel/webaudio'
import type { Audio } from '../export/wav.ts'

export type RenderOptions = {
  cps: number
  cycles: number
  /** Seconds after the last cycle, for releases, echoes and reverb. */
  tail: number
  sampleRate: number
  progress?(done: number): void
  signal?: AbortSignal
}

// Rendering pauses this long before each chunk boundary while the next chunk is scheduled.
const margin = 0.1
// Four chunks per cycle, one per beat.
const parts = 4

/**
 * Render a pattern through SuperDough in an offline context, one beat at a time, like
 * live playback: voices end during rendering, so the polyphony limit behaves the same.
 * SuperDough holds one global context, so the live one closes. Prepare playback again afterwards.
 */
export async function renderPattern(pattern: Pattern, options: RenderOptions): Promise<Audio> {
  const { cps, cycles, tail, sampleRate } = options
  const context = new OfflineAudioContext(2, Math.ceil((cycles / cps + tail) * sampleRate), sampleRate)
  // SuperDough closes the context it replaces, and an offline context has no close().
  Object.defineProperty(context, 'close', { value: () => Promise.resolve(), configurable: true })
  setAudioContext(context)
  setSuperdoughAudioController(null)
  try {
    await initAudio({ maxPolyphony: 48 })
    registerSynthSounds()
    const chunked = typeof context.suspend === 'function'
    let rendering: Promise<AudioBuffer> | undefined
    const chunks = cycles * parts
    for (let chunk = 0; chunk < chunks; chunk++) {
      options.signal?.throwIfAborted()
      const haps = pattern.queryArc(chunk / parts, (chunk + 1) / parts).filter(hap => hap.hasOnset())
        .sort((a, b) => Number(a.whole.begin) - Number(b.whole.begin))
      for (const hap of haps) {
        const begin = Number(hap.whole.begin)
        await superdough({ ...hap.value }, begin / cps, Number(hap.duration) / cps, cps, begin)
      }
      if (!chunked) continue
      const pause = chunk < chunks - 1 ? context.suspend((chunk + 1) / parts / cps - margin) : undefined
      if (rendering) await context.resume()
      else rendering = context.startRendering()
      if (pause) {
        await pause
        // Let finished voices report their end before the next chunk counts them.
        await new Promise(resolve => setTimeout(resolve))
      }
      options.progress?.((chunk + 1) / chunks)
    }
    rendering ??= context.startRendering()
    const buffer = await rendering
    options.progress?.(1)
    return { sampleRate, channels: [buffer.getChannelData(0), buffer.getChannelData(1)] }
  } finally {
    setAudioContext(null)
    setSuperdoughAudioController(null)
    resetGlobalEffects()
  }
}
