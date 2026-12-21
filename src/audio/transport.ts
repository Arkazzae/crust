import { defaultBars, ticks } from '../project/read.ts'

export interface Engine {
  prepare(): Promise<void>
  /** With a count-in, a bar of clicks plays before the cue. */
  start(at: number, countIn?: boolean): void
  stop(): void
  position(): number
  setEnd(cycle: number): void
}

export function createTransport(
  engine: Engine,
  report: (error: unknown) => void,
  invalidate: () => void = () => {},
  /** The project's length in bars. Playback loops over it. */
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

  function position() {
    if (state !== 'playing') return cue
    const absolute = engine.position()
    if (countFrom !== undefined && absolute < countFrom) return countFrom % length()
    return absolute >= end ? 0 : absolute % length()
  }

  /** The beat of a count-in, from 1 to 4, or 0 once it is over. */
  function counting() {
    if (state !== 'playing' || countFrom === undefined) return 0
    const left = countFrom - engine.position()
    return left > 0 ? Math.max(1, Math.min(4, Math.floor((1 - left) * 4) + 1)) : 0
  }

  function stop(at = 0) {
    request++
    clearInterval(timer)
    if (state === 'playing') engine.stop()
    state = 'idle'
    countFrom = undefined
    cue = at
    invalidate()
  }

  function setLoop(value: boolean) {
    loop = value
    const current = state === 'playing' ? Math.max(engine.position(), countFrom ?? -Infinity) : cue
    const bars = length()
    end = loop ? Infinity : (Math.floor(current / bars) + 1) * bars
    engine.setEnd(end)
    clearInterval(timer)
    // The scheduler gates the notes. This check also resets the controls in a hidden tab.
    if (!loop && state === 'playing') {
      timer = setInterval(() => {
        if (engine.position() >= end) stop()
      }, 30)
    }
  }

  function run(countIn = false) {
    countFrom = countIn ? cue : undefined
    engine.start(cue, countIn)
    state = 'playing'
    setLoop(loop)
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

  /** Play from the cue after a bar of count-in, for recording. Playback that is running stops first. */
  async function record() {
    if (state !== 'idle') stop(position())
    return begin(true)
  }

  function seek(at: number) {
    if (!Number.isFinite(at)) return
    cue = Math.max(0, Math.min(length() - 1 / ticks, at))
    invalidate()
    if (state !== 'playing') return
    engine.stop()
    run()
  }

  return {
    toggle, record, seek, stop, position, setLoop, counting,
    get state() { return state },
    get loop() { return loop },
  }
}

export type Transport = ReturnType<typeof createTransport>
