import { emptyCounts, placeNotes, type TimedNote } from '../import/place.ts'
import { midi, notesIn, rest } from '../project/grid.ts'

/**
 * A note played during a take. Times are cycles on the transport's own count, which keeps rising across loops, so a
 * note held over the loop's end still knows its length. Velocity runs from 0 to 1.
 */
export type TakeNote = { pitch: number, velocity: number, start: number, end: number }
export type TakeBar = { tokens: readonly string[], values: readonly number[] }
/** Replace clears what the playhead passed and keeps the last pass. Overdub keeps every note and adds the take. */
export type TakeMode = 'replace' | 'overdub'
export type TakeOptions = {
  /** Where recording began and ended, in cycles on the same count as the notes. */
  from: number
  to: number
  /** Bars in the project, and steps in each bar of the track. */
  length: number
  count: number
  mode: TakeMode
  /** The project's position at a cycle, when the loop goes over some of its bars. */
  route?: (cycle: number) => number
}

const wrap = (value: number, size: number) => ((value % size) + size) % size

/**
 * The bar the track plays in one cycle of the transport's count, while a take is still recording into it.
 *
 * An overdub plays the project's bar with the notes the take placed in the cycles before it. A note from the same cycle
 * waits for the next pass, because the player has just heard it, also when it was played a little early and its step is
 * still to come. When the take ends, the same notes are written the same way.
 *
 * A take that replaces clears every step as the playhead gets there, notes of its own earlier passes too, so the only
 * notes left are the ones being played.
 */
export function takeBar(notes: readonly TakeNote[], bars: readonly TakeBar[], cycle: number, options: Omit<TakeOptions, 'to'>): TakeBar {
  const { route = (at: number) => at, from, length, count, mode } = options
  if (mode === 'replace') return { tokens: Array<string>(count).fill(rest), values: Array<number>(count).fill(1) }
  const index = wrap(Math.floor(route(cycle)), length)
  return cycle <= from ? bars[index] : placeTake(notes, bars, { ...options, to: cycle }).bars[index]
}

/**
 * Fit a take into a track's bars, each note on its nearest step. A note played up to half a step before recording
 * began lands on its first step. Returns every bar, with those the take did not touch exactly as they were, and the
 * steps, counted from the first bar, where the take starts a note.
 */
export function placeTake(notes: readonly TakeNote[], bars: readonly TakeBar[], options: TakeOptions) {
  const { from, to, length, count, mode, route = (cycle: number) => cycle } = options
  const size = length * count
  const per = 32 / count
  // The step of the project that plays at a step of the take. Both sit on the same place in their bars.
  const place = (step: number) => wrap(Math.round(route(step / count) * count), size)
  const first = Math.ceil(from * count - 1e-9)
  const end = Math.ceil(to * count - 1e-9)
  // When the take last played each step of the project.
  const last = new Map<number, number>()
  for (let step = first; step < end; step++) last.set(place(step), step)

  const touched = new Set<number>()
  const started = new Set<number>()
  const timed: TimedNote[] = []
  if (mode === 'replace') for (const step of last.keys()) touched.add(Math.floor(step / count))
  let recorded = 0
  for (const note of notes) {
    if (note.start < from - 0.5 / count || note.start >= to) continue
    const at = Math.max(first, Math.round(note.start * count))
    if (at >= end) continue
    const step = place(at)
    if (mode === 'replace' && last.get(step) !== at) continue
    const steps = Math.max(1, Math.round(Math.min(note.end, to) * count) - at)
    timed.push({ pitch: note.pitch, velocity: note.velocity, start: step * per, end: (step + steps) * per })
    touched.add(Math.floor(step / count))
    started.add(step)
    recorded++
  }
  bars.forEach((bar, index) => {
    for (const note of notesIn(bar.tokens)) {
      const step = index * count + note.step
      if (mode === 'replace' && last.has(step)) continue
      const velocity = bar.values[note.step] ?? 1
      for (const pitch of note.pitches) {
        timed.push({ pitch: midi(pitch), velocity, start: step * per, end: (step + note.length) * per })
      }
    }
  })
  const counts = emptyCounts()
  const placed = placeNotes(timed, length, count, counts)
  const result = bars.map((bar, index) => {
    if (!touched.has(index)) return { tokens: [...bar.tokens], values: [...bar.values] }
    // A note the take left alone keeps its exact velocity.
    const values = placed[index].values.map((value, i) =>
      placed[index].tokens[i] === bar.tokens[i] && !started.has(index * count + i) ? bar.values[i] ?? value : value)
    return { tokens: placed[index].tokens, values }
  })
  const changed = result.some((bar, index) => bar.tokens.join() !== bars[index].tokens.join()
    || bar.values.some((value, i) => value !== (bars[index].values[i] ?? 1)))
  return { bars: result, counts, recorded, changed, started }
}
