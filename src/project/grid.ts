import { defaultBars, type Span, type Track } from './read.ts'

export type Step = Span & { note: string }
export type Bar = Span & { steps: Step[] }
export type Patch = Span & { text: string }

export const rest = '~'
export const lowest = 24
export const highest = 107
/** Steps in each bar of an editable track. */
export const resolution = 16
const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const offsets: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const token = /^(?:~|[a-g][#b]?[0-8])$/i

export function isNote(text: string) {
  return token.test(text)
}

// MIDI numbers, with c4 at 60.
export function midi(note: string) {
  const name = note.toLowerCase()
  const accidental = name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0
  return (Number(name.at(-1)) + 1) * 12 + offsets[name[0]] + accidental
}

export function noteName(value: number) {
  return names[value % 12] + (Math.floor(value / 12) - 1)
}

// Studio edits one shape: eight bracketed bars of sixteen pitches or rests
// inside <…>. Every other playable rule stays read-only until edited in Code.
export function readGrid(track: Pick<Track, 'notes' | 'literal' | 'controls'>, length = defaultBars): Bar[] | undefined {
  if (track.controls.fast || track.controls.slow) return
  const { notes } = track
  const outer = /^\s*<([^<>]*)>\s*$/.exec(notes)
  if (!outer || outer[1].replace(/\[[^[\]]*\]/g, '').trim()) return
  const groups = [...notes.matchAll(/\[([^[\]]*)\]/g)]
  if (groups.length !== length) return
  // The reader rejects escapes, so the literal's text starts one character after its quote.
  const base = track.literal.start + 1
  const grid: Bar[] = []
  for (const group of groups) {
    const start = base + group.index
    const items = [...group[1].matchAll(/\S+/g)]
    if (items.length !== resolution || items.some(item => !isNote(item[0]))) return
    grid.push({
      start, end: start + group[0].length,
      steps: items.map(item => ({
        note: item[0].toLowerCase(),
        start: start + 1 + item.index,
        end: start + 1 + item.index + item[0].length,
      })),
    })
  }
  return grid
}

export function checkNotes(notes: readonly string[], count = resolution) {
  if (notes.length !== count || !notes.every(isNote)) {
    throw new RangeError(`Use ${count} pitches with an octave or rests (~).`)
  }
}

// Replace only the tokens that differ. Spacing, comments and equal steps stay byte-identical.
export function barPatches(bar: Bar, notes: readonly string[]): Patch[] {
  checkNotes(notes)
  return bar.steps.flatMap((step, i) => step.note === notes[i].toLowerCase() ? []
    : [{ start: step.start, end: step.end, text: notes[i].toLowerCase() }])
}

export function applyPatches(source: string, patches: Patch[]) {
  const sorted = [...patches].sort((a, b) => b.start - a.start)
  sorted.forEach((patch, i) => {
    if (i && patch.end > sorted[i - 1].start) throw new RangeError('Overlapping source edits.')
  })
  return sorted.reduce((text, { start, end, text: value }) => text.slice(0, start) + value + text.slice(end), source)
}
