import { applyPatches, type Patch } from './grid.ts'
import { skipTrivia, type Span } from './read.ts'

// A comment that ends the line a track ends on, such as `note("c4"), // the low one`.
const trailing = /^[ \t]*(\/\/[^\r\n]*|\/\*(?:(?!\*\/)[^\r\n])*\*\/)(?=[ \t]*\r?\n)/

/** Where the comments directly above a track begin, or the track itself. Comments further up stay in their place. */
function lead(source: string, from: number, start: number, whole: boolean) {
  const text = source.slice(from, start)
  const first = text.length - text.trimStart().length
  if (whole) return from + first
  const comments = text.trimEnd()
  const gap = [...comments.matchAll(/\n[ \t]*\r?\n\s*/g)].at(-1)
  return from + (gap ? gap.index + gap[0].length : first)
}

/**
 * The source with its tracks in another order. Order lists the present place of each track from the first to the last.
 * A track takes along the comment above it, which names it, and one at the end of its line. The commas, the spacing
 * and the indentation belong to the place, so moving a track back restores every byte. Whole takes along every comment
 * between two tracks. Undefined when the text between the tracks is not in a form this can keep.
 */
export function reorder(source: string, tracks: readonly Span[], open: number, order: readonly number[], whole = false) {
  let from = open + (trailing.exec(source.slice(open))?.[0].length ?? 0)
  const parts: { body: Span, tail: Span }[] = []
  for (const [i, track] of tracks.entries()) {
    const body = { start: lead(source, from, track.start, whole), end: track.end }
    const comma = skipTrivia(source, track.end)
    const last = i === tracks.length - 1
    if (source[comma] !== ',' && !last) return
    const end = source[comma] === ',' ? comma + 1 : track.end
    // A comment between a track and its comma has no place of its own to stay in.
    if (source.slice(track.end, end).replace(',', '').trim()) return
    const tail = { start: end, end: end + (trailing.exec(source.slice(end))?.[0].length ?? 0) }
    parts.push({ body, tail })
    from = tail.end
  }
  const text = ({ start, end }: Span) => source.slice(start, end)
  const patches: Patch[] = parts.flatMap(({ body, tail }, place) => {
    const moved = parts[order[place]]
    return [{ ...body, text: text(moved.body) }, { ...tail, text: text(moved.tail) }].filter(patch => patch.text !== text(patch))
  })
  return applyPatches(source, patches)
}
