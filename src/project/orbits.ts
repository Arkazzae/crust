import { maxBars, valueAt, type Parameter, type Track } from './read.ts'
import { isHit } from './sounds.ts'

type Voice = Pick<Track, 'name' | 'controls'>
type Mapped = Pick<Track, 'controls'>

/** Seconds of reverb SuperDough plays without .roomsize(). */
export const roomRest = 2

/** SuperDough plays a track without .orbit() on orbit 1. */
export function orbitOf(track: Mapped) {
  return track.controls.orbit?.value ?? 1
}

/** The tracks on an orbit, which Pump lowers together when it targets it. */
export function onOrbit<T extends Mapped>(tracks: readonly T[], orbit: number) {
  return tracks.filter(track => orbitOf(track) === orbit)
}

/** Whether a track lowers this orbit with Pump. */
export function lowered(tracks: readonly Mapped[], orbit: number) {
  return tracks.some(track => track.controls.duckorbit?.value === orbit)
}

/** Where Pump starts: the first other track on another orbit, a pitched sound before a drum or noise. */
export function defaultTarget(tracks: readonly (Voice & Pick<Track, 'synth'>)[], index: number) {
  const own = orbitOf(tracks[index])
  const others = tracks.filter((track, i) => i !== index && orbitOf(track) !== own)
  const pick = others.find(track => !isHit(track.synth, track.controls) && !['white', 'pink', 'brown'].includes(track.synth)) ?? others[0]
  return pick ? orbitOf(pick) : (own + 1) % 16
}

/** Names the tracks on an orbit, the first one and a count of the rest. */
export function targetText(tracks: readonly Voice[], orbit: number) {
  const names = onOrbit(tracks, orbit).map(track => track.name)
  if (!names.length) return { text: `Empty bus ${orbit}`, full: `Bus ${orbit}, no track plays on it`, empty: true }
  const full = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
  return { text: names[0] + (names.length > 1 ? ` +${names.length - 1}` : ''), full: `${full}, bus ${orbit}`, empty: false }
}

// What tracks on one bus share, with the send that makes a track use it and what SuperDough plays without the call.
// A track without .delaytime() follows the tempo.
const shared = [
  { key: 'delaytime', send: 'delay', rest: 'tempo', name: 'Echo times' },
  { key: 'delayfeedback', send: 'delay', rest: 0.5, name: 'Echo repeats' },
  { key: 'roomsize', send: 'room', rest: roomRest, name: 'Space sizes' },
] as const

const sends = (track: Mapped, send: 'delay' | 'room') => {
  const arg = track.controls[send]
  return !!arg && (arg.bars ?? [arg.value]).some(value => value > 0)
}

/**
 * Buses whose tracks ask for different echoes or spaces, with the names of what differs. SuperDough keeps one echo
 * and one reverb per orbit, so the latest note decides for every track on it.
 */
export function busClashes(tracks: readonly Mapped[]) {
  const clashes = new Map<number, string[]>()
  for (const { key, send, rest, name } of shared) {
    const used = tracks.filter(track => sends(track, send))
    for (const orbit of new Set(used.map(orbitOf))) {
      // Tracks that take turns can ask for different sizes. Only a bar where two of them ask at once is a clash.
      const differ = Array.from({ length: maxBars }, (_, bar) => new Set(onOrbit(used, orbit)
        .filter(track => valueAt(track.controls[send]!, bar) > 0)
        .map(track => track.controls[key] ? valueAt(track.controls[key], bar) : rest)).size > 1)
      if (differ.includes(true)) clashes.set(orbit, [...clashes.get(orbit) ?? [], name])
    }
  }
  return clashes
}

/** The tracks on a bus that set the size of its reverb, or are about to while a dial turns. */
export function sizing<T extends Mapped & { dial?: Parameter }>(tracks: readonly T[], orbit: number) {
  return onOrbit(tracks, orbit).filter(track => track.dial === 'roomsize' || (sends(track, 'room') && track.controls.roomsize))
}

/**
 * The size of every reverb the tracks play into. Buses with the same size share one, but a bus that Pump lowers has its
 * own. A track that sets no size takes the one another track gives their bus.
 */
export function roomSizes(tracks: readonly Mapped[]) {
  const shared = new Set<number>()
  const own: number[] = []
  const used = tracks.filter(track => sends(track, 'room'))
  for (const orbit of new Set(used.map(orbitOf))) {
    const sizes = new Set(onOrbit(used, orbit).flatMap(track => {
      const size = track.controls.roomsize ?? sizing(tracks, orbit).at(-1)?.controls.roomsize
      return size ? size.bars ?? [size.value] : [roomRest]
    }))
    if (lowered(tracks, orbit)) own.push(...sizes)
    else for (const size of sizes) shared.add(size)
  }
  return [...shared, ...own]
}
