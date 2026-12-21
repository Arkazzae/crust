import type { Track } from './read.ts'
import { isHit } from './sounds.ts'

type Voice = Pick<Track, 'name' | 'controls'>

/** SuperDough plays a track without .orbit() on orbit 1. */
export function orbitOf(track: Pick<Track, 'controls'>) {
  return track.controls.orbit?.value ?? 1
}

/** The tracks Pump lowers when it targets an orbit. */
export function onOrbit<T extends Voice>(tracks: readonly T[], orbit: number) {
  return tracks.filter(track => orbitOf(track) === orbit)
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

/**
 * Buses whose tracks send to the delay with different times. SuperDough keeps one delay per orbit,
 * so the latest note sets the time for every track on it. A track without .delaytime() follows the tempo.
 */
export function delayClashes(tracks: readonly Pick<Track, 'controls'>[]) {
  const times = new Map<number, Set<number | 'tempo'>>()
  for (const track of tracks) {
    if (!((track.controls.delay?.value ?? 0) > 0)) continue
    const orbit = orbitOf(track)
    const set = times.get(orbit) ?? new Set()
    set.add(track.controls.delaytime?.value ?? 'tempo')
    times.set(orbit, set)
  }
  return new Set([...times].filter(([, set]) => set.size > 1).map(([orbit]) => orbit))
}
