import type { NoteEvent } from '../audio/score.ts'
import { midi } from '../project/grid.ts'

export type Box = { x: number, y: number, width: number, height: number }

/**
 * A track's notes as boxes on its lane, in the lane's own units, with u for one unit of the interface's scale.
 * A box is as long as its note, less a hairline before the next one, so a run of repeated notes stays a run.
 * Pitches share the height evenly, so a chord shows as separate lines.
 */
export function noteBoxes(events: readonly Pick<NoteEvent, 'start' | 'duration' | 'note'>[], width: number, height: number, bars: number, u = 1): Box[] {
  if (!events.length) return []
  const pitches = events.map(event => midi(event.note))
  const low = Math.min(...pitches)
  const span = Math.max(...pitches) - low
  const unit = width / bars
  const edge = Math.min(2 * u, height / 6)
  // A narrow range keeps its notes near the middle instead of spreading two pitches over the whole lane.
  const row = Math.min((height - 2 * edge) / (span + 1), 5 * u)
  const thick = Math.max(2 * u, Math.min(row - 0.5 * u, 4 * u))
  const middle = height / 2
  return events.map((event, i) => {
    const length = event.duration * unit
    return {
      x: event.start * unit,
      y: middle - (pitches[i] - low - span / 2) * row - thick / 2,
      width: Math.max(Math.min(length, u), length - Math.min(u, length * 0.25)),
      height: thick,
    }
  })
}
