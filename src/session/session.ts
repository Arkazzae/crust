import { rescoreCutoff, score, type Voice } from '../audio/score.ts'
import { cutoff } from '../devices/cutoff.ts'

type Edit = { index: number, before: string, after: string }
type Preview = { index: number, value: number, tracks: Voice[] }
const historyLimit = 80

export function createSession(source: string, changed: () => void = () => {}) {
  let project = score(source)
  let preview: Preview | undefined
  const past: Edit[] = []
  const future: Edit[] = []

  function argument(index: number) {
    const arg = project.tracks[index]?.controls.lpf
    if (!arg) throw new RangeError('This track has no cutoff argument.')
    return arg
  }

  function cancel() {
    if (!preview) return
    preview = undefined
    changed()
  }

  function setCutoff(index: number, hz: number) {
    cutoff.validate(hz)
    const { start, end, value } = argument(index)
    if (value === hz) return cancel()
    const before = project.source
    const after = before.slice(0, start) + hz + before.slice(end)
    // Only publish the revision after parsing and building the new pattern succeeds.
    project = rescoreCutoff(project, after, index)
    preview = undefined
    past.push({ index, before, after })
    if (past.length > historyLimit) past.shift()
    future.length = 0
    changed()
  }

  function beginCutoff(index: number) {
    cancel()
    const initial = argument(index).value
    const original = project.tracks[index]
    const gesture = { index, value: initial, tracks: [...project.tracks] }
    preview = gesture
    return {
      initial,
      move(hz: number) {
        if (preview !== gesture || gesture.value === hz) return
        cutoff.validate(hz)
        // Always start from the applied pattern. A long drag never grows the chain.
        gesture.tracks[index] = hz === initial ? original : {
          ...original, pattern: original.pattern.lpf(hz),
        }
        gesture.value = hz
        changed()
      },
      finish() {
        if (preview !== gesture) return
        try {
          setCutoff(index, gesture.value)
        } finally {
          if (preview === gesture) cancel()
        }
      },
      cancel() {
        if (preview === gesture) cancel()
      },
    }
  }

  function restore(from: Edit[], to: Edit[], key: 'before' | 'after') {
    const edit = from.at(-1)
    if (!edit) return cancel()
    project = rescoreCutoff(project, edit[key], edit.index)
    preview = undefined
    from.pop()
    to.push(edit)
    changed()
    return edit.index
  }

  return {
    get project() { return project },
    get audibleTracks() { return preview?.tracks ?? project.tracks },
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    cutoffAt(index: number) {
      return preview?.index === index ? preview.value : argument(index).value
    },
    setCutoff, beginCutoff, cancel,
    undo: () => restore(past, future, 'before'),
    redo: () => restore(future, past, 'after'),
  }
}

export type Session = ReturnType<typeof createSession>
