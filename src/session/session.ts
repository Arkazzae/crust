import { score, type Score, type Voice } from '../audio/score.ts'
import { cutoff } from '../devices/cutoff.ts'

type Revision = { source: string, index: number }
type Edit = { kind: 'cutoff' | 'code', before: Revision, after: Revision }
type Preview = { index: number, value: number, tracks: Voice[] }
type Change = Edit['kind'] | 'preview'
const historyLimit = 80

export function createSession(source: string, changed: (change: Change) => void = () => {}) {
  let project = score(source)
  let selected = Math.min(2, project.tracks.length - 1)
  let draft = source
  let preview: Preview | undefined
  const past: Edit[] = []
  const future: Edit[] = []
  const dirty = () => draft !== project.source

  function select(index: number) {
    if (project.tracks[index]) selected = index
  }

  function argument(index: number) {
    const arg = project.tracks[index]?.controls.lpf
    if (!arg) throw new RangeError('This track has no cutoff argument.')
    return arg
  }

  function cancel() {
    if (!preview) return
    preview = undefined
    changed('preview')
  }

  function publish(next: Score, index: number, kind: Edit['kind']) {
    project = next
    draft = project.source
    preview = undefined
    select(index)
    changed(kind)
  }

  function commit(next: Score, index: number, kind: Edit['kind']) {
    const before = { source: project.source, index: kind === 'code' ? selected : index }
    const after = { source: next.source, index }
    past.push({ kind, before, after })
    if (past.length > historyLimit) past.shift()
    future.length = 0
    publish(next, index, kind)
  }

  function setDraft(text: string) {
    cancel()
    draft = text
  }

  function applyDraft(offset?: number) {
    if (!dirty()) return
    // Parsing and scoring must both succeed before any applied state changes.
    const next = score(draft, project)
    const at = offset === undefined ? -1 : next.tracks.findIndex(t => offset >= t.start && offset <= t.end)
    commit(next, at < 0 ? Math.min(selected, next.tracks.length - 1) : at, 'code')
  }

  function requireClean() {
    if (dirty()) throw new Error('Apply or revert the Code draft first.')
  }

  function setCutoff(index: number, hz: number) {
    requireClean()
    cutoff.validate(hz)
    const { start, end, value } = argument(index)
    if (value === hz) return cancel()
    const after = project.source.slice(0, start) + hz + project.source.slice(end)
    commit(score(after, project), index, 'cutoff')
  }

  function beginCutoff(index: number) {
    requireClean()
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
        changed('preview')
      },
      finish() {
        if (preview !== gesture) return
        try {
          if (gesture.value !== initial) setCutoff(index, gesture.value)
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
    if (dirty()) return
    const edit = from.at(-1)
    if (!edit) return cancel()
    const revision = edit[key]
    const next = score(revision.source, project)
    from.pop()
    to.push(edit)
    publish(next, revision.index, edit.kind)
    return revision.index
  }

  return {
    get project() { return project },
    get selected() { return selected },
    get draft() { return draft },
    get dirty() { return dirty() },
    get audibleTracks() { return preview?.tracks ?? project.tracks },
    get canUndo() { return !dirty() && past.length > 0 },
    get canRedo() { return !dirty() && future.length > 0 },
    cutoffAt(index: number) {
      return preview?.index === index ? preview.value : argument(index).value
    },
    select, setDraft, applyDraft, revert: () => { draft = project.source },
    setCutoff, beginCutoff, cancel,
    undo: () => restore(past, future, 'before'),
    redo: () => restore(future, past, 'after'),
  }
}

export type Session = ReturnType<typeof createSession>
