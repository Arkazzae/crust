import { score, type Score, type Voice } from '../audio/score.ts'
import { cutoff } from '../devices/cutoff.ts'
import { identity, type Identity } from '../project/identity.ts'
import { bars, steps } from '../project/read.ts'

export interface SessionData {
  source: string
  draft?: string
  ids: Identity[]
  track: string
  clip: string
  step: number
  fallback: string
}

type Revision = { source: string, index: number, ids: Identity[] }
type Edit = { kind: 'cutoff' | 'code', before: Revision, after: Revision }
type Preview = { index: number, value: number, tracks: Voice[] }
export type Change = Edit['kind'] | 'preview' | 'draft' | 'view'
const historyLimit = 80

export function createSession(source: string, changed: (change: Change) => void = () => {}) {
  let project = score(source)
  let selected = Math.min(2, project.tracks.length - 1)
  let draft = source
  let cue = 0
  let fallback = 'Untitled'
  let preview: Preview | undefined
  const past: Edit[] = []
  const future: Edit[] = []
  const dirty = () => draft !== project.source

  function select(index: number) {
    if (project.tracks[index] && selected !== index) {
      selected = index
      changed('view')
    }
  }

  function setCue(position: number) {
    if (position === cue || !(position >= 0 && position < bars)) return
    cue = position
    changed('view')
  }

  function snapshot(): SessionData {
    const track = project.tracks[selected]
    return {
      source: project.source, draft: dirty() ? draft : undefined,
      ids: project.tracks.map(identity), track: track.id,
      clip: track.clips[Math.floor(cue)], step: Math.floor(cue * steps) % steps, fallback,
    }
  }

  function withTitle(next: Score) {
    return /^\uFEFF?\/\//.test(next.source) ? next : { ...next, title: fallback }
  }

  // The caller validates and scores the candidate before replacing a live project.
  function open(next: Score, saved?: SessionData, name = 'Untitled') {
    fallback = saved?.fallback ?? name
    project = withTitle(next)
    preview = undefined
    draft = saved?.draft ?? next.source
    const index = project.tracks.findIndex(t => t.id === saved?.track)
    selected = index < 0 ? Math.min(2, project.tracks.length - 1) : index
    const bar = saved ? project.tracks[selected].clips.indexOf(saved.clip) : -1
    cue = bar < 0 ? 0 : bar + (saved?.step ?? 0) / steps
    past.length = future.length = 0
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
    const clip = project.tracks[selected].clips[Math.floor(cue)]
    const bar = next.tracks[index].clips.indexOf(clip)
    if (bar >= 0) cue = bar + cue % 1
    project = withTitle(next)
    draft = project.source
    preview = undefined
    selected = index
    changed(kind)
  }

  function commit(next: Score, index: number, kind: Edit['kind']) {
    const before = { source: project.source, index: kind === 'code' ? selected : index, ids: project.tracks.map(identity) }
    const after = { source: next.source, index, ids: next.tracks.map(identity) }
    past.push({ kind, before, after })
    if (past.length > historyLimit) past.shift()
    future.length = 0
    publish(next, index, kind)
  }

  function setDraft(text: string) {
    cancel()
    if (draft === text) return
    draft = text
    changed('draft')
  }

  function applyDraft(offset?: number) {
    if (!dirty()) return
    // Parsing and scoring must both succeed before any applied state changes.
    const next = score(draft, project)
    const at = offset === undefined ? -1 : next.tracks.findIndex(t => offset >= t.start && offset <= t.end)
    const same = next.tracks.findIndex(t => t.id === project.tracks[selected].id)
    const active = same >= 0 ? same : Math.min(selected, next.tracks.length - 1)
    commit(next, at < 0 || active !== selected ? active : at, 'code')
  }

  function requireClean() {
    if (dirty()) throw new Error('Apply or revert the Code draft first.')
  }

  function rename(title: string) {
    requireClean()
    const label = title.trim()
    if (!label || label.length > 80 || /[\r\n\u2028\u2029]/.test(label)) {
      throw new Error('Use a name on one line, up to 80 characters.')
    }
    if (label === project.title) return
    const original = project.source
    const prefix = original.startsWith('\uFEFF') ? '\uFEFF' : ''
    const body = original.slice(prefix.length)
    const line = '// ' + label
    const next = body.startsWith('//') ? body.replace(/^\/\/[^\r\n]*/, () => line)
      : line + (body.includes('\r\n') ? '\r\n' : '\n') + body
    commit(score(prefix + next, project), selected, 'code')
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
    const next = score(revision.source, project, revision.ids)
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
    get cue() { return cue },
    open, snapshot, rename, select, setCue, setDraft, applyDraft, revert: () => setDraft(project.source),
    setCutoff, beginCutoff, cancel,
    undo: () => restore(past, future, 'before'),
    redo: () => restore(future, past, 'after'),
  }
}

export type Session = ReturnType<typeof createSession>
