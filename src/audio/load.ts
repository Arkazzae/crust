/** What the probe on the audio thread sends: how many gaps between blocks lasted 0, 1, 2… ms, and the frames they span. */
export type Blocks = { gaps: readonly number[], frames: number, late: number }

/**
 * The share of its time the audio thread spends rendering, from 0 to 1. A browser renders a few blocks in a row for each
 * call of the sound card, then waits for the next call. A gap inside a row is the time one block takes, and the longest
 * gaps also hold the wait. How many blocks make a row shows while the load is low, and stays the same after that.
 * Undefined until then, and for a card that asks for one block at a time, where every gap holds a wait.
 */
export function createEstimate(sampleRate: number) {
  let row: number | undefined
  return ({ gaps, frames }: Blocks) => {
    const total = gaps.reduce((sum, count) => sum + count, 0)
    if (!total) return undefined
    if (gaps[0] > total / 4) {
      // Leave out one gap in a hundred at the long end, where the machine was busy with something else.
      let top = gaps.length - 1
      for (let rest = total / 100; top > 0 && (rest -= gaps[top]) > 0;) top--
      row = total / gaps.reduce((sum, count, ms) => ms > top / 2 ? sum + count : sum, 0)
    }
    if (!row || row < 1.5) return undefined
    let waits = Math.round(total / row)
    let busy = 0
    let blocks = 0
    for (let ms = gaps.length - 1; ms >= 0; ms--) {
      const inside = Math.max(0, gaps[ms] - waits)
      waits = Math.max(0, waits - gaps[ms])
      busy += inside * ms
      blocks += inside
    }
    return Math.min(1, busy / blocks / (frames / total / sampleRate * 1000))
  }
}

// The audio clock falls behind by at least one call of the sound card when the sound breaks up. Less than this is the
// two clocks drifting apart, and more than two seconds is a computer that slept.
const slip = 4
const slept = 2000

/** Tells for each report whether the sound broke up. Chromium counts that itself. Elsewhere the audio clock falls behind. */
export function createDropouts() {
  let late: number | undefined
  let events: number | undefined
  return (now: number, counted?: number) => {
    const slipped = late === undefined ? 0 : now - late
    const more = counted !== undefined && events !== undefined && counted > events
    late = now
    events = counted
    return counted === undefined ? slipped > slip && slipped < slept : more
  }
}

type Value = Record<string, unknown>
type Costs = Record<string, number>
/** A track's part of the load, from 0 to 1, and what costs the most in it. */
export type TrackLoad = { track: string, share: number, most: string }

// What each part of a voice took, as a percentage of one core, with 24 voices of it in Chromium and Firefox on one
// machine. Another machine changes all of them, and only their ratios matter here.
const lfo = 0.6
const reverb = (size: number) => 4 + 1.5 * size

function voiceCosts(value: Value): Costs {
  const on = (...keys: string[]) => keys.some(key => value[key] !== undefined)
  const sources: Costs = { supersaw: 0.4 * Number(value.unison ?? 5), pulse: 0.5, sbd: 0.35 }
  const costs: Costs = { [value.s === 'supersaw' ? 'unison' : 'voices']: sources[String(value.s)] ?? 0.15 }
  const filters = ['cutoff', 'hcutoff', 'bandf'].filter(key => on(key)).length
  const moving = [on('cutoff') && on('lprate', 'lpdepth'), on('bandf') && on('bprate', 'bpdepth')].filter(Boolean).length
  if (filters) costs.filter = filters * 0.05 + moving * lfo
  if (on('crush')) costs.crush = 0.2
  if (on('distort')) costs.distortion = 0.4
  if (on('phaserrate') && value.phaserdepth !== 0) costs.phaser = lfo
  if (on('tremolo')) costs.tremolo = lfo
  if (on('compressor')) costs.compressor = 0.5
  if (on('vib')) costs.vibrato = 0.2
  if (on('fmi')) costs.FM = 0.3
  return costs
}

type Playing = { count: number, now: Costs, sum: Costs, since: number, last: number, value: Value }

/**
 * Adds up what each track costs from its voices. The audio thread renders every track at once, so its time cannot be
 * measured track by track, and this is an estimate. Times are in seconds.
 */
export function createLedger(clock: () => number) {
  const tracks = new Map<string, Playing>()
  let count = 0
  let peak = 0
  let from = clock()

  function settle(item: Playing) {
    const now = clock()
    for (const [key, cost] of Object.entries(item.now)) item.sum[key] = (item.sum[key] ?? 0) + cost * (now - item.since)
    item.since = now
    if (item.count) item.last = now
  }

  return {
    /** A voice of a track starts. Call the result once, when it ends. */
    enter(track: string, value: Value) {
      const item = tracks.get(track) ?? { count: 0, now: {}, sum: {}, since: clock(), last: clock(), value }
      tracks.set(track, item)
      const costs = Object.entries(voiceCosts(value))
      const add = (by: number) => {
        settle(item)
        item.count += by
        count += by
        for (const [key, cost] of costs) item.now[key] = item.count ? (item.now[key] ?? 0) + by * cost : 0
      }
      // SuperDough adds to the value as it plays it. What counts here is there from the start.
      item.value = { room: value.room, roomsize: value.roomsize, orbit: value.orbit, crustOwnRoom: value.crustOwnRoom }
      add(1)
      peak = Math.max(peak, count)
      return () => { if (tracks.get(track) === item) add(-1) }
    },
    /** The most voices at once and the share of each track since the last call, the heaviest track first. */
    read() {
      const now = clock()
      const span = Math.max(now - from, 0.001)
      from = now
      // A reverb runs until its tail is over. The tracks that feed one share what it costs.
      const size = (item: Playing) => Number(item.value.roomsize ?? 2)
      const roomOf = ({ value }: Playing) => value.crustOwnRoom ? `bus ${value.orbit}` : value.roomsize ?? 2
      const rooms = new Map<unknown, Playing[]>()
      for (const item of tracks.values()) {
        settle(item)
        if (Number(item.value.room) > 0 && now - item.last <= size(item) * 1.5) {
          rooms.set(roomOf(item), [...rooms.get(roomOf(item)) ?? [], item])
        }
      }
      const loads = [...tracks].map(([track, item]) => {
        const costs = Object.entries(item.sum).map(([key, sum]) => [key, sum / span] as const)
        item.sum = {}
        const room = rooms.get(roomOf(item))
        if (room?.includes(item)) costs.push(['reverb', reverb(Math.max(...room.map(size))) / room.length])
        const total = costs.reduce((sum, [, cost]) => sum + cost, 0)
        return { track, total, most: costs.sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'voices' }
      }).filter(item => item.total > 0).sort((a, b) => b.total - a.total)
      const all = loads.reduce((sum, item) => sum + item.total, 0)
      const voices = peak
      peak = count
      return { voices, tracks: loads.map(({ track, total, most }): TrackLoad => ({ track, share: total / all, most })) }
    },
    /** An export closes the context the voices play in, so they never report their end. */
    clear() {
      tracks.clear()
      count = peak = 0
      from = clock()
    },
  }
}
