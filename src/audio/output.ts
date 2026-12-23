import { Cyclist, note, stack, type Pattern } from '@strudel/core'
import { mini } from '@strudel/mini'
import {
  getAudioContext, getSuperdoughAudioController, initAudio, registerSynthSounds,
  resetGlobalEffects, webaudioOutput,
} from '@strudel/webaudio'
import { openDuckTarget } from './duck.ts'
import { createFrozen, type FrozenBar } from './frozen.ts'
import { polyphony } from './live.ts'
import { createLookahead, wake } from './lookahead.ts'
import { flatMaster, masterChain, type Master, type MasterChain } from './master.ts'
import { createProbe, watchVoices, type Load } from './probe.ts'
import { closeRooms, dropRooms, openRoom, prepareRooms } from './room.ts'
import { alongRoute, dipOnly } from './score.ts'
import type { Engine } from './transport.ts'

const interval = 0.04
const latency = 0.05

/** What a take asks for: no clicks, clicks only during its count-in, or on every beat while recording. */
export type Clicks = 'off' | 'count' | 'all'
// A click on each beat, the first one higher. It is stacked with the mix only here, so it never reaches the source
// or an export.
const clickPattern = () => note(mini('c6 g5 g5 g5')).s('sine').decay(0.05).sustain(0).release(0.01).gain(0.5).orbit(15)
  .withValue(value => ({ ...value, click: true }))

/** Before runs after the audio unlocks and before the first beat, for example to load sampled instruments. */
export function createOutput(cps: number, mix: (cycle?: number) => Pattern, report: (error: unknown) => void,
  before: () => Promise<unknown> = async () => {}, measured: (load: Load) => void = () => {}) {
  const probe = createProbe(measured)
  const frozen = createFrozen()
  let context: AudioContext
  let clock: Cyclist | undefined
  const lookahead = createLookahead(latency)
  let ready: Promise<void> | undefined
  let closes = 0
  let origin = 0
  let end = Infinity
  // Notes before this cycle stay silent while a count-in plays the bar before it.
  let begin = -Infinity
  let clicks: Clicks = 'off'
  // The metronome clicks on every beat, whatever a take asks for, and stays on when the take ends.
  let metronome = false
  // Which bar plays in each cycle while the transport loops over part of the project.
  let route: ((cycle: number) => number) | undefined
  // Whether the mix can change from one cycle to the next, as it does while a take overdubs.
  let layered = false
  // The last note scheduled and the time it sounds, which ties the audio clock to the transport's cycles.
  let anchor: { cycle: number, time: number } | undefined
  // After a tempo change, the notes already scheduled still play at the tempo before. Each entry says until when, the
  // cycle it ends on and its speed.
  let tempos: { until: number, cycle: number, cps: number }[] = []
  let volume = 0.72
  let master = flatMaster
  let chain: MasterChain | undefined
  let monitor: GainNode | undefined
  let playing = false
  let sizes: readonly number[] = []
  let rooms: Promise<void> | undefined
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

  /** Keep reverbs of these sizes ready for the next playback. */
  function setRooms(next: readonly number[]) {
    sizes = next
    if (clock) rooms = prepareRooms(sizes, playing)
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
    const at = closes
    await initAudio({ maxPolyphony: polyphony })
    // An export took over while the effects loaded. The next Play starts again.
    if (at !== closes) throw new Error('The audio closed while it started')
    registerSynthSounds()
    void probe.attach(context)
    const cyclist = new Cyclist({
      interval, latency,
      // Only the clock that schedules runs ahead. It wakes more often than Strudel would wake it.
      getTime: () => lookahead.time(context.currentTime, cyclist.clock.getPhase()),
      setInterval(run) {
        const next = () => cyclist.clock.getPhase()
        const wakeUp = async () => {
          // SuperDough builds notes in steps. A pause lets the ones of this run, which sound first, go ahead.
          for (let on = next() > 0; on; on = lookahead.behind(context.currentTime, next())) {
            run()
            await undefined
          }
        }
        // The first run settles too little, and its notes take the longest to build, so another follows it at once.
        queueMicrotask(wakeUp)
        return setInterval(wakeUp, wake * 1000)
      },
      onSchedule(event, time, speed) {
        const cycle = origin + Number(event.whole.begin)
        anchor = { cycle, time }
        const { click, ...bar } = event.value as { click?: boolean } & Partial<FrozenBar>
        if (cycle < end && (click ? metronome || clicks === 'all' || cycle < begin : cycle >= begin)) {
          if (bar.crustSegment) return frozen.play(bar as FrozenBar, time, cycle, speed)
          if (bar.crustTrack && frozen.covers(bar.crustTrack, cycle)) {
            // Pump still lowers its target on each note of a frozen track.
            if (event.value.duckorbit === undefined) return
            event = event.withValue(dipOnly)
          }
          openDuckTarget(event.value)
          openRoom(event.value)
          watchVoices(event.value.s)
          void webaudioOutput(event, time, speed).catch(report)
        }
      },
      onError: report,
    })
    // Cyclist.now() reads the position from the time that sounds.
    cyclist.getTime = () => context.currentTime
    clock = cyclist
    clock.setCps(cps)
    connect()
    setRooms(sizes)
  }

  function setTempo(next: number) {
    if (next === cps) return
    const from = clock?.clock.getPhase()
    if (from) {
      const now = context.currentTime
      const cycle = cycleNow()
      const last = tempos.at(-1) ?? { until: now, cycle }
      const until = from + latency
      frozen.cut(until)
      // Two changes before the clock wakes leave the one between them unheard.
      if (until > last.until) tempos.push({ until, cycle: last.cycle + (until - last.until) * cps, cps })
    }
    cps = next
    clock?.setCps(cps)
  }

  /** The cycle that sounds now, by the count of this playback. */
  function cycleNow() {
    const now = context.currentTime
    tempos = tempos.filter(tempo => tempo.until > now)
    const [tempo] = tempos
    if (tempo) return tempo.cycle - (tempo.until - now) * tempo.cps
    // Cyclist.now() reports the previous scheduling window. Align it with audible time.
    return clock!.now() + (interval - latency) * cps
  }

  function refresh() {
    if (!clock) return
    let music: Pattern
    if (layered) music = alongRoute(mix, route ?? (cycle => cycle))
    else {
      const whole = mix()
      music = route ? alongRoute(() => whole, route) : whole
    }
    frozen.keep(music, clock.clock.getPhase() + latency)
    void clock.setPattern((metronome || clicks !== 'off' ? stack(music, clickPattern()) : music).early(origin)).catch(report)
  }

  function setClicks(next: Clicks) {
    if (next === clicks) return
    clicks = next
    refresh()
  }

  function setMetronome(next: boolean) {
    if (next === metronome) return
    metronome = next
    refresh()
  }

  /** Ask for the mix again in every cycle, by the transport's own count, or play one mix throughout. */
  function setLayered(next: boolean) {
    if (next === layered) return
    layered = next
    refresh()
  }

  /** The transport's cycle at a time on the audio clock, while it plays or just after it stopped. */
  function cycleAt(time: number) {
    return anchor && anchor.cycle + (time - anchor.time) * cps
  }

  /** When a cycle of the transport plays on the audio clock, once playback has scheduled its first note. */
  function timeAt(cycle: number) {
    return anchor && anchor.time + (cycle - anchor.cycle) / cps
  }

  /** Load everything playback needs. A failed load can be tried again. */
  function load() {
    context = getAudioContext()
    const loading = ready ??= initialize().catch(error => {
      if (ready === loading) ready = undefined
      throw error
    })
    return loading
  }

  // Called directly from a gesture. A rejected unlock can be retried.
  async function unlock() {
    const loading = load()
    await Promise.all([context.resume(), loading])
  }

  /**
   * Load ahead of the first Play, so it only has to start the sound. Browsers keep the context suspended until a
   * gesture. One that lets a page play on its own would soon start it and run it from then on, so it is suspended here.
   */
  async function warm() {
    // Playback got there first, or an export did and holds SuperDough's context.
    if (ready || closes) return
    try {
      const loading = load()
      void context.suspend().catch(() => {})
      await loading
    } catch {
      // Play loads again and says what is wrong.
    }
  }

  const engine: Engine = {
    async prepare() {
      // Until the first note of this playback is scheduled, no time belongs to its cycles.
      anchor = undefined
      await unlock()
      await Promise.all([before(), rooms])
    },
    start(at, countIn = false) {
      if (!clock) throw new Error('Audio is unavailable')
      // A count-in starts a bar early and keeps that bar silent, apart from the clicks.
      origin = countIn ? at - 1 : at
      begin = countIn ? at : -Infinity
      anchor = undefined
      playing = true
      // A seek starts again right after it stops, and nothing should hold up the page now.
      setRooms(sizes)
      probe.reset()
      refresh()
      void clock.start().catch(report)
    },
    stop() {
      if (!clock) return
      clock.stop()
      tempos = []
      frozen.clear()
      // SuperDough replaces the destination when it clears outstanding tails.
      resetGlobalEffects()
      closeRooms()
      connect()
      playing = false
      setRooms(sizes)
    },
    position() {
      return origin + (clock ? Math.max(0, cycleNow()) : 0)
    },
    setEnd(cycle) { end = cycle },
    setRoute(at) {
      if (at === route) return
      route = at
      refresh()
    },
  }

  /**
   * An offline render takes SuperDough's context, so the live one closes first, and the next Play prepares a new one.
   * SuperDough empties its pool of reusable nodes when the context changes, but a voice that ends while the old
   * context closes hands its nodes back afterwards, and a render that reused one would fail. Resolves once the old
   * context has closed and its last voices have ended.
   */
  async function detach() {
    clock?.stop()
    probe.detach()
    frozen.clear()
    dropRooms()
    playing = false
    closes++
    const loading = ready
    clock = undefined
    ready = undefined
    chain = undefined
    monitor = undefined
    analysers = []
    const live = context as AudioContext | undefined
    if (!live || live.state === 'closed') return
    // SuperDough hands a render the effects it is still loading here, so they finish first.
    await loading?.catch(() => {})
    await live.close().catch(() => {})
    await new Promise(resolve => setTimeout(resolve))
  }

  return {
    engine, refresh, setTempo, setVolume, setMaster, setRooms, level, detach, setClicks, setMetronome, setLayered, cycleAt, timeAt,
    /** Start audio for live notes, without asking to load sampled instruments as Play does. */
    unlock,
    warm,
    /** The sample rate playback has, or will most likely have. */
    get rate() { return ready ? context.sampleRate : 48000 },
    /** Whether live notes can sound now. An export holds SuperDough's context while it renders. */
    get live() { return !!clock && context === getAudioContext() && context.state === 'running' },
  }
}
