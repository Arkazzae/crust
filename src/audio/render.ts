import type { Pattern } from '@strudel/core'
import {
  getSuperdoughAudioController, initAudio, registerSynthSounds, resetGlobalEffects, setAudioContext,
  setSuperdoughAudioController, superdough,
} from '@strudel/webaudio'
import type { Audio } from '../export/wav.ts'
import { openDuckTarget } from './duck.ts'
import { flatMaster, masterChain, type Master } from './master.ts'

export type RenderOptions = {
  cps: number
  cycles: number
  /** Seconds after the last cycle, for releases, echoes and reverb. */
  tail: number
  sampleRate: number
  /** The master after every track. Leave it out to render exactly what the Strudel file plays. */
  master?: Master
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
  const { cps, cycles, tail, sampleRate, master = flatMaster } = options
  // A short silent lead, trimmed at the end, gives a duck on the first beat a moment before it.
  const quantum = 128 / sampleRate
  const lead = Math.ceil(0.02 / quantum) * quantum
  const frames = Math.ceil((cycles / cps + tail) * sampleRate)
  // The limiter looks ahead, so its output comes a little late. Trim that too, so the mix lines up with stems.
  const delay = await latency(master, sampleRate)
  const context = new OfflineAudioContext(2, frames + Math.round(lead * sampleRate) + delay, sampleRate)
  // SuperDough closes the context it replaces, and an offline context has no close().
  Object.defineProperty(context, 'close', { value: () => Promise.resolve(), configurable: true })
  setAudioContext(context)
  setSuperdoughAudioController(null)
  try {
    await initAudio({ maxPolyphony: 48 })
    registerSynthSounds()
    const output = getSuperdoughAudioController().output.destinationGain
    masterChain(context, output, context.destination, master)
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
        openDuckTarget(hap.value)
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
    const start = Math.round(lead * sampleRate) + delay
    const channel = (index: number) => buffer.getChannelData(index).slice(start, start + frames)
    return { sampleRate, channels: [channel(0), channel(1)] }
  } finally {
    setAudioContext(null)
    setSuperdoughAudioController(null)
    resetGlobalEffects()
  }
}

/** Frames the master delays the sound by, measured with a click through the same nodes. */
async function latency(master: Master, sampleRate: number) {
  if (!master.limit) return 0
  const context = new OfflineAudioContext(1, Math.round(sampleRate * 0.05), sampleRate)
  const buffer = context.createBuffer(1, 1, sampleRate)
  buffer.getChannelData(0)[0] = 0.1
  const click = new AudioBufferSourceNode(context, { buffer })
  const input = new GainNode(context)
  click.connect(input)
  masterChain(context, input, context.destination, { ...flatMaster, limit: true })
  click.start(0)
  const samples = (await context.startRendering()).getChannelData(0)
  let loudest = 0
  for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i]) > Math.abs(samples[loudest])) loudest = i
  return loudest
}
