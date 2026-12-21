import type { Track } from './read.ts'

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
  const pick = others.find(track => !['sbd', 'white', 'pink', 'brown'].includes(track.synth)) ?? others[0]
  return pick ? orbitOf(pick) : (own + 1) % 16
}

/** Names the tracks on an orbit, the first one and a count of the rest. */
export function targetText(tracks: readonly Voice[], orbit: number) {
  const names = onOrbit(tracks, orbit).map(track => track.name)
  if (!names.length) return { text: `Empty orbit ${orbit}`, full: `Orbit ${orbit}, no track plays on it`, empty: true }
  const full = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
  return { text: names[0] + (names.length > 1 ? ` +${names.length - 1}` : ''), full: `${full}, orbit ${orbit}`, empty: false }
}
