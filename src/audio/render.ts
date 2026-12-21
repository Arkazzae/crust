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
  // A short silent lead, trimmed at the end, gives a duck on the first beat a moment before it.
  const quantum = 128 / sampleRate
  const lead = Math.ceil(0.02 / quantum) * quantum
  const frames = Math.ceil((cycles / cps + tail) * sampleRate)
  const context = new OfflineAudioContext(2, frames + Math.round(lead * sampleRate), sampleRate)
  // SuperDough closes the context it replaces, and an offline context has no close().
  Object.defineProperty(context, 'close', { value: () => Promise.resolve(), configurable: true })
  setAudioContext(context)
  setSuperdoughAudioController(null)
  try {
    await initAudio({ maxPolyphony: 48 })
    registerSynthSounds()
    const chunked = typeof context.suspend === 'function'
    let rendering: Promise<AudioBuffer> | undefined
    // Pauses in time order. A beat pause lets the next beat be scheduled. A duck pause lets SuperDough
    // read the context time 10 ms before a trigger, as it does while playing, so the duck lands on time.
    const pauses: { time: number, beat: boolean, reached: Promise<void> }[] = []
    const taken = new Set<number>()
    const pause = (time: number, beat: boolean) => {
      const step = Math.ceil(time / quantum - 1e-9)
      if (taken.has(step) || step * quantum <= context.currentTime || step * quantum >= context.length / sampleRate) return
      taken.add(step)
      pauses.push({ time: step * quantum, beat, reached: context.suspend(step * quantum) })
      pauses.sort((a, b) => a.time - b.time)
    }
    const settle = () => new Promise(resolve => setTimeout(resolve))
    const chunks = cycles * parts
    for (let chunk = 0; chunk < chunks; chunk++) {
      options.signal?.throwIfAborted()
      const haps = pattern.queryArc(chunk / parts, (chunk + 1) / parts).filter(hap => hap.hasOnset())
        .sort((a, b) => Number(a.whole.begin) - Number(b.whole.begin))
      for (const hap of haps) {
        const begin = Number(hap.whole.begin)
        await superdough({ ...hap.value }, lead + begin / cps, Number(hap.duration) / cps, cps, begin)
        if (chunked && hap.value.duckorbit !== undefined) pause(lead + begin / cps - 0.01, false)
      }
      if (!chunked) continue
      if (chunk < chunks - 1) pause(lead + (chunk + 1) / parts / cps - margin, true)
      if (rendering) await context.resume()
      else rendering = context.startRendering()
      // Run up to the next beat pause, stopping at each duck on the way.
      while (pauses.length) {
        const next = pauses.shift()!
        await next.reached
        // Let finished voices and duck timers report before anything reads the context again.
        await settle()
        if (next.beat) break
        await context.resume()
      }
      options.progress?.((chunk + 1) / chunks)
    }
    rendering ??= context.startRendering()
    const buffer = await rendering
    options.progress?.(1)
    const start = Math.round(lead * sampleRate)
    const channel = (index: number) => buffer.getChannelData(index).slice(start, start + frames)
    return { sampleRate, channels: [channel(0), channel(1)] }
  } finally {
    setAudioContext(null)
    setSuperdoughAudioController(null)
    resetGlobalEffects()
  }
}
