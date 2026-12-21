/** Whole bars that repeat: from the first one up to, but not including, the last number. */
export type LoopRange = { from: number, to: number }

/** From a cycle on, playback runs along the project, then round the range each time it gets to the range's end. */
type Leg = { cycle: number, shift: number, range?: LoopRange, turn: number }

const start: Leg = { cycle: -Infinity, shift: 0, turn: Infinity }

/**
 * The transport counts cycles that only rise, so audio times, takes and held notes keep their order across loops. The
 * route says which bar of the project each cycle plays. Without a range that is the cycle itself, and the project
 * repeats because its patterns do.
 */
export function createRoute() {
  let legs = [start]

  /** The project's position at a cycle. Past the last bar it counts on, as the patterns do. */
  function at(cycle: number) {
    let leg = start
    for (const next of legs) if (next.cycle <= cycle) leg = next
    const { shift, range, turn } = leg
    return !range || cycle < turn ? cycle + shift : range.from + (cycle - turn) % (range.to - range.from)
  }

  return {
    at,
    /** Playback starts again, so earlier cycles no longer matter. */
    reset() { legs = [start] },
    /** From this cycle, go on from the bar that plays there, and stay in the range once playback gets to its end. */
    follow(cycle: number, range: LoopRange | undefined, length: number) {
      const position = at(cycle)
      const shift = Math.round(position - cycle)
      const pass = Math.floor(position / length) * length
      const turn = range ? pass + range.to - shift + (position - pass < range.to ? 0 : length) : Infinity
      const last = legs.at(-1)!
      if (last.shift !== shift || last.range !== range || last.turn !== turn) legs.push({ cycle, shift, range, turn })
    },
    /** Whether every cycle plays its own bar, so the patterns can play as they are. */
    get straight() { return legs.every(leg => !leg.shift && !leg.range) },
  }
}
