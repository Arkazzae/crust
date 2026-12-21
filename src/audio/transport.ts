import { defaultBars, ticks } from '../project/read.ts'
import { createRoute, type LoopRange } from './route.ts'

export interface Engine {
  prepare(): Promise<void>
  /** With a count-in, a bar of clicks plays before the cue. */
  start(at: number, countIn?: boolean): void
  stop(): void
  position(): number
  setEnd(cycle: number): void
  /** The project's position at each cycle, or nothing while a cycle plays its own bar. */
  setRoute(at: ((cycle: number) => number) | undefined): void
}

const wrap = (value: number, size: number) => ((value % size) + size) % size

export function createTransport(
  engine: Engine,
  report: (error: unknown) => void,
  invalidate: () => void = () => {},
  /** The project's length in bars. Playback loops over it, or over a range of its bars. */
  length: () => number = () => defaultBars,
) {
  let state: 'idle' | 'starting' | 'playing' = 'idle'
  let cue = 0
  let loop = true
  let end = Infinity
  let request = 0
  let timer: ReturnType<typeof setInterval> | undefined
  // Where playback starts after a count-in. Until then the position stays on the cue.
  let countFrom: number | undefined
  // A take of a set number of bars stops playback where it ends.
  let limit = Infinity
  let range: LoopRange | undefined
  const route = createRoute()

  /** The range playback keeps to, if any. A take of a set number of bars runs straight through them. */
  const held = () => loop && limit === Infinity ? range : undefined
  const outside = (at: number, bars: LoopRange | undefined) => !!bars && (at < bars.from || at >= bars.to)
  /** The cycle that sounds now, or the cue's while the count-in plays. */
  const now = () => Math.max(engine.position(), countFrom ?? -Infinity)

  function position() {
    if (state !== 'playing') return cue
    const cycle = now()
    return cycle >= end ? 0 : barAt(cycle)
  }

  /** The project's position at a cycle of this playback, or of the last one once it has stopped. */
  function barAt(cycle: number) {
    return wrap(route.at(cycle), length())
  }

  /** The beat of a count-in, from 1 to 4, or 0 once it is over. */
  function counting() {
    if (state !== 'playing' || countFrom === undefined) return 0
    const left = countFrom - engine.position()
    return left > 0 ? Math.max(1, Math.min(4, Math.floor((1 - left) * 4) + 1)) : 0
  }

  function stop(at = held()?.from ?? 0) {
    request++
    clearInterval(timer)
    if (state === 'playing') engine.stop()
    state = 'idle'
    countFrom = undefined
    limit = Infinity
    cue = at
    invalidate()
  }

  // Settle where playback goes from this cycle on, and where it ends without the loop.
  function follow(cycle: number) {
    const bars = length()
    route.follow(cycle, held(), bars)
    engine.setRoute(route.straight ? undefined : route.at)
    end = Math.min(loop ? Infinity : Math.round(cycle - barAt(cycle)) + bars, limit)
    engine.setEnd(end)
    clearInterval(timer)
    // The scheduler gates the notes. This check also resets the controls in a hidden tab.
    if (end < Infinity) {
      timer = setInterval(() => {
        if (engine.position() >= end) stop()
      }, 30)
    }
  }

  function setLoop(value: boolean) {
    loop = value
    if (state === 'playing') follow(now())
  }

  /** The whole bars of a range that the project has, or nothing when that is all of them or none. */
  function within({ from, to }: LoopRange): LoopRange | undefined {
    const bars = length()
    from = Math.max(0, Math.floor(from))
    to = Math.min(bars, Math.ceil(to))
    return to > from && to - from < bars ? { from, to } : undefined
  }

  /** Loop over some bars of the project, or over all of it again. Playback that is running goes on from its bar. */
  function setRange(next: LoopRange | undefined) {
    range = next && within(next)
    if (next) loop = true
    if (state === 'playing') follow(now())
    invalidate()
  }

  /** The project changed its length, so the range keeps to the bars that are left. */
  function fit() {
    range = range && within(range)
    if (state === 'playing') follow(now())
  }

  function run(countIn = false) {
    countFrom = countIn ? cue : undefined
    // The first notes are scheduled as the engine starts, so it needs the route before that.
    route.reset()
    follow(cue)
    engine.start(cue, countIn)
    state = 'playing'
    invalidate()
  }

  async function begin(countIn: boolean) {
    const token = ++request
    state = 'starting'
    invalidate()
    try {
      await engine.prepare()
      if (token !== request) return false
      run(countIn)
      return true
    } catch (error) {
      if (token !== request) return false
      stop(cue)
      report(error)
      return false
    }
  }

  async function toggle() {
    if (state !== 'idle') {
      stop(position())
      return
    }
    await begin(false)
  }

  /**
   * Play from the cue after a bar of count-in, for recording, and stop at a cycle if one is given. Playback that is
   * running stops first. A take without a set end keeps to the range, so a cue outside it moves to its first bar.
   */
  async function record(until = Infinity) {
    if (state !== 'idle') stop(position())
    limit = until
    if (outside(cue, held())) cue = held()!.from
    return begin(true)
  }

  /** Playback that goes on after a take no longer stops where the take would have ended. */
  function unlimit() {
    limit = Infinity
    if (state === 'playing') setLoop(loop)
  }

  function seek(at: number) {
    if (!Number.isFinite(at)) return
    limit = Infinity
    cue = Math.max(0, Math.min(length() - 1 / ticks, at))
    invalidate()
    if (state !== 'playing') return
    engine.stop()
    run()
  }

  return {
    toggle, record, unlimit, seek, stop, position, barAt, setLoop, setRange, fit, counting,
    get state() { return state },
    get loop() { return loop },
    /** The bars to loop over, also while Loop is off, or nothing for the whole project. */
    get range() { return range },
    /** The cycle where playback ends, or ended. */
    get end() { return end },
  }
}

export type Transport = ReturnType<typeof createTransport>
