import { defaultBars, ticks } from '../project/read.ts'

export interface Engine {
  prepare(): Promise<void>
  start(at: number): void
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

  function position() {
    if (state !== 'playing') return cue
    const absolute = engine.position()
    return absolute >= end ? 0 : absolute % length()
  }

  function stop(at = 0) {
    request++
    clearInterval(timer)
    if (state === 'playing') engine.stop()
    state = 'idle'
    cue = at
    invalidate()
  }

  function setLoop(value: boolean) {
    loop = value
    const current = state === 'playing' ? engine.position() : cue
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

  function run() {
    engine.start(cue)
    state = 'playing'
    setLoop(loop)
    invalidate()
  }

  async function toggle() {
    if (state !== 'idle') {
      stop(position())
      return
    }
    const token = ++request
    state = 'starting'
    invalidate()
    try {
      await engine.prepare()
      if (token === request) run()
    } catch (error) {
      if (token !== request) return
      stop(cue)
      report(error)
    }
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
    toggle, seek, stop, position, setLoop,
    get state() { return state },
    get loop() { return loop },
  }
}

export type Transport = ReturnType<typeof createTransport>
