import { Cyclist, type Pattern } from '@strudel/core'
import {
  getAudioContext, getSuperdoughAudioController, initAudio, registerSynthSounds,
  resetGlobalEffects, webaudioOutput,
} from '@strudel/webaudio'
import { openDuckTarget } from './duck.ts'
import { polyphony } from './live.ts'
import { flatMaster, masterChain, type Master, type MasterChain } from './master.ts'
import type { Engine } from './transport.ts'

const interval = 0.04
const latency = 0.05

/** Before runs after the audio unlocks and before the first beat, for example to load sampled instruments. */
export function createOutput(cps: number, mix: () => Pattern, report: (error: unknown) => void, before: () => Promise<unknown> = async () => {}) {
  let context: AudioContext
  let clock: Cyclist | undefined
  let ready: Promise<void> | undefined
  let origin = 0
  let end = Infinity
  let volume = 0.72
  let master = flatMaster
  let chain: MasterChain | undefined
  let monitor: GainNode | undefined
  let analysers: AnalyserNode[] = []
  const samples = new Float32Array(512)

  function setVolume(value: number) {
    volume = value
    monitor?.gain.setTargetAtTime(value, context.currentTime, 0.01)
  }

  function setMaster(next: Master) {
    master = next
    chain?.set(next)
  }

  // SuperDough's output runs through the master, as an export does. The monitor volume and meters come last.
  function connect() {
    chain?.release()
    monitor?.disconnect()
    monitor = new GainNode(context, { gain: volume })
    chain = masterChain(context, getSuperdoughAudioController().output.destinationGain, monitor, master)
    monitor.connect(context.destination)
    const splitter = context.createChannelSplitter(2)
    monitor.connect(splitter)
    analysers = [0, 1].map(channel => {
      const meter = context.createAnalyser()
      meter.fftSize = samples.length
      splitter.connect(meter, channel)
      return meter
    })
  }

  function level(channel: number) {
    const meter = analysers[channel]
    if (!meter) return 0
    meter.getFloatTimeDomainData(samples)
    let peak = 0
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
    return Math.max(0, Math.min(1, 1 + Math.log10(peak) / 3))
  }

  async function initialize() {
    await initAudio({ maxPolyphony: polyphony })
    registerSynthSounds()
    clock = new Cyclist({
      interval, latency,
      getTime: () => context.currentTime,
      onSchedule(event, time, speed) {
        if (origin + Number(event.whole.begin) < end) {
          openDuckTarget(event.value)
          void webaudioOutput(event, time, speed).catch(report)
        }
      },
      onError: report,
    })
    clock.setCps(cps)
    connect()
  }

  function setTempo(next: number) {
    cps = next
    clock?.setCps(cps)
  }

  function refresh() {
    if (clock) void clock.setPattern(mix().early(origin)).catch(report)
  }

  // Called directly from a gesture. A rejected unlock can be retried.
  async function unlock() {
    context = getAudioContext()
    const unlocked = context.resume()
    ready ??= initialize().catch(error => {
      ready = undefined
      throw error
    })
    await Promise.all([unlocked, ready])
  }

  const engine: Engine = {
    async prepare() {
      await unlock()
      await before()
    },
    start(at) {
      if (!clock) throw new Error('Audio is unavailable')
      origin = at
      refresh()
      void clock.start().catch(report)
    },
    stop() {
      if (!clock) return
      clock.stop()
      // SuperDough replaces the destination when it clears outstanding tails.
      resetGlobalEffects()
      connect()
    },
    position() {
      // Cyclist.now() reports the previous scheduling window. Align it with audible time.
      return origin + Math.max(0, (clock?.now() ?? 0) + (interval - latency) * cps)
    },
    setEnd(cycle) { end = cycle },
  }

  /**
   * An offline render takes SuperDough's context, so the live one closes first, and the next Play prepares a new one.
   * SuperDough empties its pool of reusable nodes when the context changes, but a voice that ends while the old
   * context closes hands its nodes back afterwards, and a render that reused one would fail. Resolves once the old
   * context has closed and its last voices have ended.
   */
  async function detach() {
    clock?.stop()
    clock = undefined
    ready = undefined
    chain = undefined
    monitor = undefined
    analysers = []
    const live = context as AudioContext | undefined
    if (!live || live.state === 'closed') return
    await live.close().catch(() => {})
    await new Promise(resolve => setTimeout(resolve))
  }

  return {
    engine, refresh, setTempo, setVolume, setMaster, level, detach,
    /** Start audio for live notes, without asking to load sampled instruments as Play does. */
    unlock,
    /** Whether live notes can sound now. An export holds SuperDough's context while it renders. */
    get live() { return !!clock && context === getAudioContext() && context.state === 'running' },
  }
}
