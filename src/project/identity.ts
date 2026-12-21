import { type Parameter, type Track } from './read.ts'

export type Initial = Partial<Record<Parameter, number>>
/** Track and clip IDs, and the control values a track opened with. A double-click on a dial restores them. */
export type Identity = { id: string, clips: string[], initial?: Initial }
type Stored = Identity & { initialCutoff?: number }

// Development previews on a LAN may lack randomUUID outside a secure context.
export function newId(): string {
  return crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')
}

// Projects saved before Stage 6 remember only the starting cutoff.
export function identity({ id, clips, initial, initialCutoff }: Stored): Identity {
  return { id, clips, initial: initial ?? (initialCutoff === undefined ? undefined : { lpf: initialCutoff }) }
}

export function initialValues(track: Track): Initial {
  return Object.fromEntries(Object.entries(track.controls).map(([key, arg]) => [key, arg.value]))
}

// Match unchanged material first. An edited slot can then keep its prior ID
// without stealing the ID of an item that moved to another slot.
function match<T>(before: T[], after: T[], tests: ((a: T, b: T) => boolean)[]) {
  const result = after.map(() => -1)
  const free = new Set(before.map((_, i) => i))
  for (const test of tests) {
    for (const sameSlot of [true, false]) {
      after.forEach((value, i) => {
        if (result[i] >= 0) return
        const index = sameSlot ? i : before.findIndex((other, j) => free.has(j) && test(other, value))
        if (free.has(index) && test(before[index], value)) {
          free.delete(index)
          result[i] = index
        }
      })
    }
  }
  return result
}

function groups(notes: string, length: number) {
  const parts = [...notes.matchAll(/\[([^[\]]*)\]/g)].map(m => m[1].trim().replace(/\s+/g, ' '))
  return parts.length === length && /^<\s*(\[[^[\]]*\]\s*)+>$/.test(notes) ? parts : []
}

/** A clip ID for every bar of the project, keeping the IDs that still fit. */
function fit(clips: string[], length: number) {
  return Array.from({ length }, (_, i) => clips[i] ?? newId())
}

export function assignIdentities(tracks: Track[], previous: (Track & Identity)[] = [], length: number) {
  const order = match<Track>(previous, tracks, [
    (a, b) => a.notes === b.notes && a.synth === b.synth && a.name === b.name,
    (a, b) => a.controls.orbit !== undefined && a.controls.orbit.value === b.controls.orbit?.value
      && previous.filter(track => track.controls.orbit?.value === a.controls.orbit?.value).length === 1
      && tracks.filter(track => track.controls.orbit?.value === b.controls.orbit?.value).length === 1,
    (a, b) => a.notes === b.notes && a.synth === b.synth,
    (a, b) => a.name === b.name,
    () => true,
  ])
  return tracks.map((track, i): Identity => {
    const old = previous[order[i]]
    if (!old) return {
      id: newId(), clips: Array.from({ length }, newId),
      initial: initialValues(track),
    }
    if (old.notes === track.notes && old.clips.length === length) return identity(old)
    const positions = match(groups(old.notes, old.clips.length), groups(track.notes, length), [(a, b) => a === b, () => true])
    // Unmatched bars keep the ID of their place unless a moved bar took it.
    const taken = new Set(positions.filter(j => j >= 0))
    const clips = positions.length ? positions.map((j, i) => j >= 0 ? old.clips[j]
      : !taken.has(i) && old.clips[i] ? old.clips[i] : newId()) : old.clips
    return { ...identity(old), clips: fit(clips, length) }
  })
}
