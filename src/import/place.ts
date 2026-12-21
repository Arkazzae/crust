import { chordLimit, highest, lowest, noteName, tokensFor, type Note } from '../project/grid.ts'

/** A note in time, in thirty-second notes from the start of the first bar. MIDI import and recording both use it. */
export type TimedNote = { pitch: number, velocity: number, start: number, end: number }
/** What fitting notes to the grid changed, counted for the summary a user reads. */
export type PlaceCounts = { cut: number, shortened: number, dropped: number, merged: number, octave: number, later: number }
export type PlacedBar = { tokens: string[], values: number[], notes: (Note & { velocity: number })[] }

export const emptyCounts = (): PlaceCounts => ({ cut: 0, shortened: 0, dropped: 0, merged: 0, octave: 0, later: 0 })

/** Sixteen steps when every note starts and ends on a sixteenth, otherwise thirty-two. */
export function stepsFor(notes: Iterable<TimedNote>) {
  for (const note of notes) if (note.start % 2 || note.end % 2) return 32
  return 16
}

/**
 * Fit notes into bars of a step grid with 16 or 32 steps. Tones that start on the same step form a chord of up to four,
 * the loudest first. A note cannot cross a bar line, and a note ends where the next one starts. Notes from the last bar
 * on are left out. Velocities run from 0 to 1; relative ones are measured against the loudest note placed.
 */
export function placeNotes(notes: Iterable<TimedNote>, bars: number, count: number, counts: PlaceCounts,
  relative = false): PlacedBar[] {
  const per = 32 / count
  type Tone = { length: number, velocity: number, cut: boolean, octave: boolean }
  const steps = new Map<number, Map<number, Tone>>()
  for (const note of notes) {
    const step = Math.round(note.start / per)
    if (step >= bars * count || step < 0) {
      counts.later++
      continue
    }
    let pitch = note.pitch
    while (pitch < lowest) pitch += 12
    while (pitch > highest) pitch -= 12
    const local = step % count
    const length = Math.max(1, Math.round(note.end / per) - step)
    const tones = steps.get(step) ?? new Map<number, Tone>()
    const same = tones.get(pitch)
    tones.set(pitch, {
      length: Math.min(count - local, Math.max(length, same?.length ?? 0)),
      velocity: Math.max(note.velocity, same?.velocity ?? 0),
      cut: local + length > count || !!same?.cut,
      octave: pitch !== note.pitch || !!same?.octave,
    })
    steps.set(step, tones)
  }
  let loudest = relative ? 0 : 1
  if (relative) for (const tones of steps.values()) for (const tone of tones.values()) loudest = Math.max(loudest, tone.velocity)
  loudest ||= 1
  const placed = Array.from({ length: bars }, () => [] as (Note & { velocity: number })[])
  for (const [step, tones] of [...steps].sort((a, b) => a[0] - b[0])) {
    const chosen = [...tones].sort((a, b) => b[1].velocity - a[1].velocity || b[0] - a[0]).slice(0, chordLimit)
    counts.dropped += tones.size - chosen.length
    counts.cut += chosen.filter(([, tone]) => tone.cut).length
    counts.octave += chosen.filter(([, tone]) => tone.octave).length
    const lengths = new Set(chosen.map(([, tone]) => tone.length))
    const levels = new Set(chosen.map(([, tone]) => tone.velocity))
    if (lengths.size > 1 || levels.size > 1) counts.merged++
    placed[Math.floor(step / count)].push({
      step: step % count,
      length: Math.max(...lengths),
      pitches: chosen.map(([pitch]) => noteName(pitch)),
      velocity: Math.min(1, Math.max(...levels) / loudest),
    })
  }
  return placed.map(list => {
    list.forEach((note, i) => {
      if (list[i + 1] && note.step + note.length > list[i + 1].step) counts.shortened++
    })
    const tokens = tokensFor(list, count)
    const values = Array<number>(count).fill(1)
    // A very soft note keeps a little level, because 0 would silence it.
    for (const note of list) values[note.step] = Math.max(0.01, Math.round(note.velocity * 100) / 100)
    return { tokens, values, notes: list }
  })
}

const plural = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`

/** The sentences a summary shows for what fitting changed. */
export function placeChanges(counts: PlaceCounts & { moved?: number }, bars: number) {
  const changes: string[] = []
  if (counts.moved) changes.push(`${plural(counts.moved, 'note')} moved to the nearest step.`)
  if (counts.cut) changes.push(`${plural(counts.cut, 'note')} cut at the end of a bar. A held note cannot cross a bar line.`)
  if (counts.shortened) changes.push(`${plural(counts.shortened, 'note')} shortened where the next note starts.`)
  if (counts.dropped) changes.push(`${plural(counts.dropped, 'chord tone')} left out. A step holds up to ${chordLimit} notes.`)
  if (counts.merged) changes.push(`Mixed lengths or velocities inside ${plural(counts.merged, 'chord')} became one per chord.`)
  if (counts.octave) changes.push(`${plural(counts.octave, 'note')} outside C1–B7 moved by octaves.`)
  if (counts.later) changes.push(`${plural(counts.later, 'note')} after bar ${bars} left out. The project is ${plural(bars, 'bar')} long.`)
  return changes
}
