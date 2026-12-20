import { score, type Score, type Voice } from '../audio/score.ts'
import { cutoff } from '../devices/cutoff.ts'
import { applyPatches, barPatches, checkNotes } from '../project/grid.ts'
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

type Revision = { source: string, index: number, bar: number, ids: Identity[] }
type Edit = { kind: 'cutoff' | 'code' | 'notes', before: Revision, after: Revision }
// A gesture auditions temporary voices. Only its release changes the applied source.
type Preview = { index: number, tracks: Voice[], cutoff?: number, bar?: number, notes?: string[] }
export type Slot = { track: number, bar: number }
export type Restored = { index: number, bar: number, kind: Edit['kind'] }
export type Change = Edit['kind'] | 'preview' | 'draft' | 'view'
const historyLimit = 80

export function createSession(source: string, changed: (change: Change) => void = () => {}) {
  let project = score(source)
  let selected = Math.min(2, project.tracks.length - 1)
  let draft = source
  let cue = 0
  let bar = 0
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
    const clip = saved ? project.tracks[selected].clips.indexOf(saved.clip) : -1
    cue = clip < 0 ? 0 : clip + (saved?.step ?? 0) / steps
    bar = Math.floor(cue)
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

  // Code edits keep the cue and the focused bar on their clips. Studio note edits
  // name the bar to show and leave the transport cue where the user put it.
  function publish(next: Score, index: number, kind: Edit['kind'], at?: number) {
    const before = project.tracks[selected].clips
    const after = next.tracks[index].clips
    if (kind !== 'notes') {
      const moved = after.indexOf(before[Math.floor(cue)])
      if (moved >= 0) cue = moved + cue % 1
    }
    const focused = after.indexOf(before[bar])
    bar = at ?? (focused >= 0 ? focused : bar)
    project = withTitle(next)
    draft = project.source
    preview = undefined
    selected = index
  }

  function commit(next: Score, index: number, kind: Edit['kind'], from?: Slot, at?: number) {
    const before = {
      source: project.source, index: from?.track ?? (kind === 'code' ? selected : index),
      bar: from?.bar ?? bar, ids: project.tracks.map(identity),
    }
    publish(next, index, kind, at)
    past.push({ kind, before, after: { source: project.source, index, bar, ids: project.tracks.map(identity) } })
    if (past.length > historyLimit) past.shift()
    future.length = 0
    changed(kind)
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

  function grid(index: number) {
    const value = project.tracks[index]?.grid
    if (!value) throw new RangeError('This track uses a rule outside the step grid. Edit it in Code.')
    return value
  }

  function stepsAt(index: number, at: number) {
    const value = grid(index)[at]
    if (!value) throw new RangeError(`Choose a bar from 1 to ${bars}.`)
    return value.steps.map(step => step.note)
  }

  // Every Studio note edit is a set of token replacements in the applied text.
  function candidate(edits: (Slot & { notes: readonly string[] })[], ids: Identity[]) {
    const patches = edits.flatMap(edit => {
      stepsAt(edit.track, edit.bar)
      return barPatches(grid(edit.track)[edit.bar], edit.notes)
    })
    return patches.length ? score(applyPatches(project.source, patches), project, ids) : undefined
  }

  function setNotes(index: number, at: number, notes: readonly string[]) {
    requireClean()
    const next = candidate([{ track: index, bar: at, notes }], project.tracks.map(identity))
    if (!next) return cancel()
    commit(next, index, 'notes', { track: index, bar: at }, at)
  }

  // Move swaps the two bars and their clip IDs. Copy replaces the target and keeps its ID.
  function moveBar(from: Slot, to: Slot, copy = false) {
    requireClean()
    const source = stepsAt(from.track, from.bar)
    const target = stepsAt(to.track, to.bar)
    if (from.track === to.track && from.bar === to.bar) return
    const ids = project.tracks.map(track => ({ ...identity(track), clips: [...track.clips] }))
    const edits = [{ ...to, notes: source }]
    if (!copy) {
      edits.push({ ...from, notes: target })
      ids[to.track].clips[to.bar] = project.tracks[from.track].clips[from.bar]
      ids[from.track].clips[from.bar] = project.tracks[to.track].clips[to.bar]
    }
    const next = candidate(edits, ids)
    if (!next) return cancel()
    commit(next, to.track, 'notes', from, to.bar)
  }

  function beginNotes(index: number, at: number) {
    requireClean()
    cancel()
    const initial = stepsAt(index, at)
    const ids = project.tracks.map(identity)
    const gesture: Preview = { index, bar: at, notes: initial, tracks: project.tracks }
    preview = gesture
    return {
      initial,
      move(notes: readonly string[]) {
        if (preview !== gesture) return
        checkNotes(notes)
        if (notes.every((note, i) => note === gesture.notes![i])) return
        // An audition uses the same validation as the commit, without touching history.
        const next = candidate([{ track: index, bar: at, notes }], ids)
        gesture.notes = [...notes]
        gesture.tracks = next?.tracks ?? project.tracks
        changed('preview')
      },
      finish() {
        if (preview !== gesture) return
        try {
          setNotes(index, at, gesture.notes!)
        } finally {
          if (preview === gesture) cancel()
        }
      },
      cancel() {
        if (preview === gesture) cancel()
      },
    }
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
    const gesture: Preview = { index, cutoff: initial, tracks: [...project.tracks] }
    preview = gesture
    return {
      initial,
      move(hz: number) {
        if (preview !== gesture || gesture.cutoff === hz) return
        cutoff.validate(hz)
        // Always start from the applied pattern. A long drag never grows the chain.
        gesture.tracks[index] = hz === initial ? original : {
          ...original, pattern: original.pattern.lpf(hz),
        }
        gesture.cutoff = hz
        changed('preview')
      },
      finish() {
        if (preview !== gesture) return
        try {
          if (gesture.cutoff !== initial) setCutoff(index, gesture.cutoff!)
        } finally {
          if (preview === gesture) cancel()
        }
      },
      cancel() {
        if (preview === gesture) cancel()
      },
    }
  }

  function restore(from: Edit[], to: Edit[], key: 'before' | 'after'): Restored | undefined {
    if (dirty()) return
    const edit = from.at(-1)
    if (!edit) {
      cancel()
      return
    }
    const revision = edit[key]
    const next = score(revision.source, project, revision.ids)
    from.pop()
    to.push(edit)
    publish(next, revision.index, edit.kind, revision.bar)
    changed(edit.kind)
    return { index: revision.index, bar: revision.bar, kind: edit.kind }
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
      return preview?.index === index && preview.cutoff !== undefined ? preview.cutoff : argument(index).value
    },
    /** The notes of one bar, including a pending audition. */
    notesAt(index: number, at: number) {
      return preview?.notes && preview.index === index && preview.bar === at ? preview.notes : stepsAt(index, at)
    },
    get cue() { return cue },
    /** The bar shown on the keys and in the piano roll. Playback keeps its own cue. */
    get bar() { return bar },
    focusBar(at: number) {
      if (Number.isInteger(at) && at >= 0 && at < bars) bar = at
    },
    open, snapshot, rename, select, setCue, setDraft, applyDraft, revert: () => setDraft(project.source),
    setCutoff, beginCutoff, setNotes, moveBar, beginNotes, cancel,
    undo: () => restore(past, future, 'before'),
    redo: () => restore(future, past, 'after'),
  }
}

export type Session = ReturnType<typeof createSession>
