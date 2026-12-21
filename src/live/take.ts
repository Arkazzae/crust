import { emptyCounts, placeNotes, type TimedNote } from '../import/place.ts'
import { midi, notesIn } from '../project/grid.ts'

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
  /** Bars in one pass of the loop, and steps in each bar of the track. */
  length: number
  count: number
  mode: TakeMode
}

const wrap = (value: number, size: number) => ((value % size) + size) % size

/**
 * Fit a take into a track's bars, each note on its nearest step. A note played up to half a step before recording
 * began lands on its first step. Returns every bar, with those the take did not touch exactly as they were.
 */
export function placeTake(notes: readonly TakeNote[], bars: readonly TakeBar[], options: TakeOptions) {
  const { from, to, length, count, mode } = options
  const size = length * count
  const per = 32 / count
  const first = Math.ceil(from * count - 1e-9)
  const end = Math.ceil(to * count - 1e-9)
  // The pass that last played each step, by step in the loop.
  const last = new Map<number, number>()
  for (let step = first; step < end; step++) last.set(wrap(step, size), Math.floor(step / size))

  const touched = new Set<number>()
  const started = new Set<number>()
  const timed: TimedNote[] = []
  if (mode === 'replace') for (const step of last.keys()) touched.add(Math.floor(step / count))
  let recorded = 0
  for (const note of notes) {
    if (note.start < from - 0.5 / count || note.start >= to) continue
    const at = Math.max(first, Math.round(note.start * count))
    if (at >= end) continue
    const step = wrap(at, size)
    if (mode === 'replace' && last.get(step) !== Math.floor(at / size)) continue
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
  return { bars: result, counts, recorded, changed }
}
