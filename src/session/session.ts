import { argument, barText, score, type Score, type Voice } from '../audio/score.ts'
import { control, quantize, validate } from '../devices/controls.ts'
import { nova } from '../devices/devices.ts'
import { resized, scoped, stretchAt, type Value } from '../devices/stretches.ts'
import {
  applyPatches, barPatches, checkNotes, full, isOnset, lengthPatches, noteName, resample, resampleLevels, resolution, resolutions,
  roundLevel, velocitiesOf, velocityCall, velocityPatches, velocityTokens, type Patch,
} from '../project/grid.ts'
import { identity, newId, type Identity } from '../project/identity.ts'
import { instrument, sampleTrackName, sampleTrackText, trackText } from '../project/instruments.ts'
import { drumNote, speedFor } from '../project/samples.ts'
import { reorder } from '../project/reorder.ts'
import {
  isSound, maxBars, perBar, skipTrivia, soundAt, synths, tempoRange, ticks, turns, valueAt, type Argument, type Parameter, type Span, type Track,
} from '../project/read.ts'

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
// A run of edits with the same group, such as stepping through one device's presets, is one undo step.
type Edit = { kind: 'control' | 'code' | 'notes' | 'tempo', control?: Parameter, group?: string, before: Revision, after: Revision }
// A gesture auditions temporary voices. Only its release changes the applied source.
type Preview = { index: number, tracks: Voice[], control?: Parameter, value?: number, bar?: number, notes?: string[], velocities?: readonly number[] }
export type Slot = { track: number, bar: number }
/** New values for a track's controls, one for the whole song or one for each bar. Null removes the call. */
export type Controls = Partial<Record<Parameter, Value | null>>
export type Restored = { index: number, bar: number, kind: Edit['kind'], control?: Parameter }
export type Change = Edit['kind'] | 'preview' | 'draft' | 'view'
const historyLimit = 80
const unsafe = (what = 'track'): never => {
  throw new Error(`Studio could not make this change safely. Edit the ${what} in Code.`)
}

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
    if (position === cue || !(position >= 0 && position < project.length)) return
    cue = position
    changed('view')
  }

  function snapshot(): SessionData {
    const track = project.tracks[selected]
    return {
      source: project.source, draft: dirty() ? draft : undefined,
      ids: project.tracks.map(identity), track: track.id,
      clip: track.clips[Math.floor(cue)], step: Math.floor(cue * ticks) % ticks, fallback,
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
    cue = clip < 0 ? 0 : clip + (saved?.step ?? 0) / ticks
    bar = Math.floor(cue)
    past.length = future.length = 0
  }

  function track(index: number) {
    const found = project.tracks[index]
    if (!found) throw new RangeError('Choose a track in this project.')
    return found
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
    bar = Math.min(next.length - 1, at ?? (focused >= 0 ? focused : bar))
    if (cue >= next.length) cue = 0
    project = withTitle(next)
    draft = project.source
    preview = undefined
    selected = index
  }

  type Details = { from?: Slot, at?: number, control?: Parameter, group?: string }
  function commit(next: Score, index: number, kind: Edit['kind'], { from, at, control, group }: Details = {}) {
    const before = {
      source: project.source, index: from?.track ?? (kind === 'code' ? selected : index),
      bar: from?.bar ?? bar, ids: project.tracks.map(identity),
    }
    // The run continues only while nothing else changed the source in between.
    const last = past.at(-1)
    const joins = group !== undefined && last?.group === group && !future.length && last.after.source === before.source
    publish(next, index, kind, at)
    const after = { source: project.source, index, bar, ids: project.tracks.map(identity) }
    if (joins) {
      last.after = after
      // A run that ends where it started leaves nothing to undo.
      if (last.before.source === after.source) past.pop()
    } else {
      past.push({ kind, control, group, before, after })
      if (past.length > historyLimit) past.shift()
    }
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

  /** Change the tempo, in beats a minute. A run of changes is one undo step. */
  function setTempo(bpm: number) {
    requireClean()
    const [low, high] = tempoRange
    if (!(bpm >= low && bpm <= high)) throw new RangeError(`Use a tempo from ${low} to ${high} BPM.`)
    const { source, tempo, tracks } = project
    // Strudel counts bars, of four beats each.
    const cpm = Number((Number(bpm.toFixed(2)) / 4).toFixed(4))
    if (cpm * 4 === project.bpm) return
    let patch: Patch
    if (tempo) patch = { ...tempo, text: String(cpm) }
    else {
      // The first line can name the project, and the tempo goes under it.
      const eol = source.includes('\r\n') ? '\r\n' : '\n'
      const start = source.match(/^\uFEFF?(\/\/[^\r\n]*(\r\n|\n))?/)![0].length
      patch = { start, end: start, text: `setcpm(${cpm})${eol}` }
    }
    const next = score(applyPatches(source, [patch]), project, tracks.map(identity))
    if (next.bpm !== cpm * 4 || next.title !== project.title && /^\uFEFF?\/\//.test(source)
      || next.tracks.some((track, i) => track.name !== tracks[i].name
        || next.source.slice(track.start, track.end) !== source.slice(tracks[i].start, tracks[i].end))) unsafe('tempo')
    commit(next, selected, 'tempo', { group: 'tempo' })
  }

  function grid(index: number) {
    const value = project.tracks[index]?.grid
    if (!value) throw new RangeError('This track uses a rule outside the step grid. Edit it in Code.')
    return value
  }

  function stepsAt(index: number, at: number) {
    const value = grid(index)[at]
    if (!value) throw new RangeError(`Choose a bar from 1 to ${project.length}.`)
    return value.steps.map(step => step.note)
  }

  function velocitiesAt(index: number, at: number) {
    stepsAt(index, at)
    return velocitiesOf(grid(index)[at])
  }

  // Every Studio note edit is a set of token replacements in the applied text. The .velocity() call
  // follows the notes: a note keeps the number at the step it starts on, a new note plays at 1,
  // and the first softer note on a track writes the call. Velocities given with an edit replace the bar's.
  function candidate(edits: (Slot & { notes: readonly string[], velocities?: readonly number[] })[], ids: Identity[]) {
    const patches: Patch[] = []
    const bars = new Map<number, { bar: number, tokens: string[], values: number[] }[]>()
    for (const edit of edits) {
      const count = stepsAt(edit.track, edit.bar).length
      const bar = grid(edit.track)[edit.bar]
      // A bar copied between grids of 16 and 32 steps keeps its timing.
      const tokens = edit.notes.length === count ? [...edit.notes] : resample(edit.notes, count)
      const given = edit.velocities
      const values = !given ? velocitiesOf(bar) : given.length === count ? [...given] : resampleLevels(given, count)
      patches.push(...barPatches(bar, tokens))
      bars.set(edit.track, [...bars.get(edit.track) ?? [], { bar: edit.bar, tokens, values }])
    }
    for (const [index, changed] of bars) {
      const voice = project.tracks[index]
      if (voice.velocity) {
        patches.push(...changed.flatMap(item => velocityPatches(grid(index)[item.bar], item.tokens, item.values)))
      } else if (!full(changed)) {
        const all = grid(index).map((bar, i) => changed.find(item => item.bar === i)
          ?? { tokens: bar.steps.map(step => step.note), values: velocitiesOf(bar) })
        patches.push({ start: voice.head, end: voice.head, text: velocityCall(all, project.source[voice.literal.start]) })
      }
    }
    if (!patches.length) return
    const next = score(applyPatches(project.source, patches), project, ids)
    // Notes and velocities must still line up, or the track would play differently from what Studio shows.
    if (edits.some(edit => !next.tracks[edit.track]?.grid)) unsafe()
    return next
  }

  function setNotes(index: number, at: number, notes: readonly string[], velocities?: readonly number[]) {
    requireClean()
    const next = candidate([{ track: index, bar: at, notes, velocities }], project.tracks.map(identity))
    if (!next) return cancel()
    commit(next, index, 'notes', { from: { track: index, bar: at }, at })
  }

  // Move swaps the two bars and their clip IDs. Copy replaces the target and keeps its ID.
  function moveBar(from: Slot, to: Slot, copy = false) {
    requireClean()
    const source = stepsAt(from.track, from.bar)
    const target = stepsAt(to.track, to.bar)
    if (from.track === to.track && from.bar === to.bar) return
    const ids = project.tracks.map(track => ({ ...identity(track), clips: [...track.clips] }))
    // Each bar takes its velocities along, to a track with or without a .velocity() call.
    const edits = [{ ...to, notes: source, velocities: velocitiesAt(from.track, from.bar) }]
    if (!copy) {
      edits.push({ ...from, notes: target, velocities: velocitiesAt(to.track, to.bar) })
      ids[to.track].clips[to.bar] = project.tracks[from.track].clips[from.bar]
      ids[from.track].clips[from.bar] = project.tracks[to.track].clips[to.bar]
    }
    const next = candidate(edits, ids)
    if (!next) return cancel()
    commit(next, to.track, 'notes', { from, at: to.bar })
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
      /** Velocities come along when the notes they belong to change step. Otherwise each step keeps its own. */
      move(notes: readonly string[], velocities?: readonly number[]) {
        if (preview !== gesture) return
        checkNotes(notes, initial.length)
        const same = velocities === gesture.velocities || velocities?.every((value, i) => value === gesture.velocities?.[i])
        if (same && notes.every((note, i) => note === gesture.notes![i])) return
        // An audition uses the same validation as the commit, without touching history.
        const next = candidate([{ track: index, bar: at, notes, velocities }], ids)
        gesture.notes = [...notes]
        gesture.velocities = velocities
        gesture.tracks = next?.tracks ?? project.tracks
        changed('preview')
      },
      finish() {
        if (preview !== gesture) return
        try {
          setNotes(index, at, gesture.notes!, gesture.velocities)
        } finally {
          if (preview === gesture) cancel()
        }
      },
      cancel() {
        if (preview === gesture) cancel()
      },
    }
  }

  // A removed call takes its line with it when nothing else is on that line.
  // Calls after it on the same line stay where they are, so they never join a comment above.
  function removal(source: string, span: Span, tidy: boolean): Patch {
    if (!tidy) return { ...span, text: '' }
    const line = source.lastIndexOf('\n', span.start - 1) + 1
    const next = source.indexOf('\n', span.end)
    const rest = source.slice(span.end, next < 0 ? source.length : next)
    if (source.slice(line, span.start).trim() || !/^\s*,?\s*$/.test(rest)) return { ...span, text: '' }
    let start = span.start
    while (start > 0 && /\s/.test(source[start - 1])) start--
    return { start, end: span.end, text: '' }
  }

  // Every control edit replaces, adds or removes literal calls in one track.
  function controlText(index: number, changes: Controls, tidy: boolean, sound?: string | readonly string[]) {
    const { source } = project
    const voice = track(index)
    const patches: Patch[] = []
    // The sound keeps its quote style. Only the name between the quotes changes.
    const named = sound === undefined ? undefined : soundText(sound)
    if (named !== undefined && named !== soundText(played(voice))) {
      patches.push({ start: voice.sound.start + 1, end: voice.sound.end - 1, text: named })
    }
    const removed: Span[] = []
    let added = ''
    for (const [key, value] of Object.entries(changes) as [Parameter, Value | null][]) {
      const arg = voice.controls[key]
      if (value === null) {
        if (arg) removed.push(arg.call)
        continue
      }
      const before = arg && heard(arg)
      const bars = rounded(key, value, before)
      if (before && same(before, bars)) continue
      const text = written(bars, source[voice.literal.start])
      if (arg) patches.push({ start: arg.start, end: arg.end, text })
      else added += `.${key}(${text})`
    }
    // Calls side by side leave together, so a device on its own line disappears with the line.
    removed.sort((a, b) => a.start - b.start)
    const merged: Span[] = []
    for (const span of removed) {
      const last = merged.at(-1)
      if (last && !source.slice(last.end, span.start).trim()) last.end = span.end
      else merged.push({ ...span })
    }
    patches.push(...merged.map(span => removal(source, span, tidy)))
    if (added) {
      const text = source.slice(voice.start, voice.end)
      const lastLine = text.slice(text.lastIndexOf('\n') + 1)
      const indent = text.includes('\n') ? '\n' + lastLine.match(/^\s*/)![0] : ''
      patches.push({ start: voice.end, end: voice.end, text: indent + added })
    }
    return patches.length ? applyPatches(source, patches) : undefined
  }

  /** What a control plays in each bar of the project. */
  function heard(arg: Pick<Argument, 'value' | 'bars'>) {
    return Array.from({ length: project.length }, (_, bar) => valueAt(arg, bar))
  }

  function same(a: readonly number[], b: readonly number[]) {
    return a.length === b.length && a.every((value, i) => value === b[i])
  }

  /** The sound of each bar of the project. */
  function played(voice: Pick<Track, 'synth' | 'sounds'>) {
    return Array.from({ length: project.length }, (_, bar) => soundAt(voice, bar))
  }

  function soundText(sound: string | readonly string[]) {
    return typeof sound === 'string' ? sound : sound.every(name => name === sound[0]) ? sound[0] : barText(sound)
  }

  /** New values for each bar, as the dial writes them. A value typed in Code stays as it is in bars that keep it. */
  function rounded(key: Parameter, value: Value, before?: readonly number[]) {
    if (typeof value !== 'number' && (value.length !== project.length || !perBar.includes(key))) {
      throw new RangeError(`Give .${key}() one value for the whole song.`)
    }
    const item = control(key)
    return Array.from({ length: project.length }, (_, bar) => {
      const next = typeof value === 'number' ? value : value[bar]
      if (typeof value !== 'number' && before?.[bar] === next) return next
      validate(item, next)
      return quantize(item, next)
    })
  }

  /** The text of a control's argument: a number, or a quoted pattern when it changes from bar to bar. */
  function written(bars: readonly number[], quote: string) {
    return bars.every(value => value === bars[0]) ? String(bars[0]) : quote + barText(bars) + quote
  }

  // The edited track must end up with exactly the expected calls and values, and nothing else may move.
  function expected(next: Score, index: number, changes: Controls, sound?: string | readonly string[]) {
    const before = project.tracks[index].controls
    const after = next.tracks[index]?.controls
    if (!after || next.tracks.length !== project.tracks.length) return false
    if (soundText(played(next.tracks[index])) !== soundText(sound ?? played(project.tracks[index]))) return false
    const want = new Map(Object.entries(before).map(([key, arg]) => [key, heard(arg)]))
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) want.delete(key)
      else want.set(key, rounded(key as Parameter, value, want.get(key)))
    }
    const keys = Object.keys(after)
    return keys.length === want.size && keys.every(key => want.has(key) && same(want.get(key)!, heard(after[key as Parameter]!)))
      && next.tracks.every((track, i) => i === index || next.source.slice(track.start, track.end)
        === project.source.slice(project.tracks[i].start, project.tracks[i].end))
  }

  /**
   * Replace, add or remove calls in one track as one revision. A sound changes `.s()` in the same revision.
   * Consecutive changes with the same group join one undo step.
   */
  function setControls(index: number, changes: Controls, focus?: Parameter, sound?: string | readonly string[], group?: string) {
    requireClean()
    const names = sound === undefined ? [] : [sound].flat()
    if (names.length > 1 && (names.length !== project.length || soundText(names) !== names[0] && names.some(name => !turns.includes(name)))) {
      throw new RangeError('The kick and sampled instruments play the whole song. Another sound can take turns only with a local synth.')
    }
    if (!names.every(isSound)) {
      throw new RangeError(`Choose one of ${synths.join(', ')}, a sampled instrument or one of your samples.`)
    }
    const ids = project.tracks.map(identity)
    let next: Score | undefined
    for (const tidy of [true, false]) {
      const text = controlText(index, changes, tidy, sound)
      if (text === undefined) return cancel()
      try {
        const candidate = score(text, project, ids)
        if (expected(candidate, index, changes, sound)) {
          next = candidate
          break
        }
      } catch (error) {
        // Joining a line can pull punctuation into a comment. Keep the plain removal then.
        if (!tidy) throw error
      }
    }
    if (!next) unsafe()
    commit(next!, index, 'control', { control: focus ?? Object.keys(changes)[0] as Parameter, group })
  }

  // A track whose synth changes along the song takes the sound in the stretch of the bar on show.
  function setSound(index: number, synth: string) {
    const voice = track(index)
    const { from, to } = stretchAt(nova, voice, project.length, bar)
    const all = to - from >= project.length
    setControls(index, {}, undefined, all ? synth : played(voice).map((name, i) => i >= from && i < to ? synth : name))
  }

  // A structural edit keeps every other track byte for byte, in order, with its ID and name.
  // Only a default name such as Track 3 may follow its new position.
  type Added = { name: string, synth: string, orbit: number }
  function structural(next: Score, kept: number[], added: Added[] = []) {
    if (next.tracks.length !== kept.length + added.length) return false
    const same = kept.every((from, to) => {
      const old = project.tracks[from]
      const now = next.tracks[to]
      const named = now.name === old.name || (old.name === `Track ${from + 1}` && now.name === `Track ${to + 1}`)
      return named && now.id === old.id && next.source.slice(now.start, now.end) === project.source.slice(old.start, old.end)
    })
    return same && added.every((item, i) => {
      const fresh = next.tracks[kept.length + i]
      return fresh.name === item.name && fresh.synth === item.synth && fresh.controls.orbit?.value === item.orbit && !!fresh.grid
    })
  }

  function attempt(text: string, ids: Identity[]) {
    try {
      return score(text, project, ids)
    } catch {
      return unsafe('tracks')
    }
  }

  /** The line break and indent a new track should use to match the source around it. */
  function layout() {
    const { tracks, source, root } = project
    const eol = source.includes('\r\n') ? '\r\n' : '\n'
    const last = tracks.at(-1)!
    const lead = source.slice(source.lastIndexOf('\n', last.start - 1) + 1, last.start)
    return { eol, indent: root.open === undefined || lead.trim() ? '  ' : lead }
  }

  /**
   * Append whole tracks written for this project as one revision. Each track text starts with its name comment and
   * must read back as a step-grid track with the given name, sound and orbit. Every other track keeps its text.
   */
  function appendTracks(items: (Added & { text: string, controls?: Identity['initial'] })[]) {
    requireClean()
    const { tracks, source, root } = project
    if (!items.length) return
    if (tracks.length + items.length > 8) throw new RangeError('A project holds up to eight tracks. Remove one to add another.')
    const { eol, indent } = layout()
    const last = tracks.at(-1)!
    const added = items.map(item => item.text).join(`,${eol}${eol}${indent}`)
    // A single track becomes the first of a stack.
    const patch = root.open === undefined
      ? { start: root.start, end: root.end, text: `stack(${eol}${indent}${source.slice(root.start, root.end)},${eol}${eol}${indent}${added}${eol})` }
      : { start: last.end, end: last.end, text: `,${eol}${eol}${indent}${added}` }
    const fresh = items.map(item => ({
      id: newId(), clips: Array.from({ length: project.length }, newId), initial: { ...item.controls, orbit: item.orbit },
    }))
    const next = attempt(applyPatches(source, [patch]), [...tracks.map(identity), ...fresh])
    if (!structural(next, tracks.map((_, i) => i), items)) unsafe('tracks')
    commit(next, tracks.length, 'code')
  }

  // A new track comes last, with an empty bar for each bar of the project, a unique name and a free orbit.
  function addTrack(key: string) {
    requireClean()
    const kind = instrument(key)
    const { tracks } = project
    if (tracks.length >= 8) throw new RangeError('A project holds up to eight tracks. Remove one to add another.')
    const names = new Set(tracks.map(t => t.name))
    let name = kind.name
    for (let n = 2; names.has(name); n++) name = `${kind.name} ${n}`
    // superdough plays a track without .orbit() on orbit 1.
    const used = new Set(tracks.map(t => t.controls.orbit?.value ?? 1))
    const orbit = Array.from({ length: 16 }, (_, i) => i).find(i => !used.has(i))!
    const rest = Array.from({ length: resolution }, () => '~').join(' ')
    const notes = '<' + Array.from({ length: project.length }, () => `[${rest}]`).join(' ') + '>'
    const text = trackText(kind, { name, notes, orbit, ...layout() })
    appendTracks([{ name, synth: kind.synth, orbit, text, controls: kind.controls }])
  }

  /**
   * A new track plays an own sample, with one note at the start of a bar: c2 for a drum, the base note for an
   * instrument. It takes a unique name and a free orbit like any new track.
   */
  function addSampleTrack(sample: string, base: number | undefined, at = bar) {
    requireClean()
    const { tracks } = project
    if (tracks.length >= 8) throw new RangeError('A project holds up to eight tracks. Remove one to add another.')
    if (!isSound(sample) || synths.includes(sample as never)) throw new RangeError('Choose a name for your sample.')
    const names = new Set(tracks.map(t => t.name))
    const stem = sampleTrackName(sample)
    let name = stem
    for (let n = 2; names.has(name); n++) name = `${stem} ${n}`
    const used = new Set(tracks.map(t => t.controls.orbit?.value ?? 1))
    const orbit = Array.from({ length: 16 }, (_, i) => i).find(i => !used.has(i))!
    const rest = Array.from({ length: resolution }, () => '~')
    const first = [noteName(base ?? drumNote), ...rest.slice(1)]
    const bars = Array.from({ length: project.length }, (_, i) => `[${(i === Math.min(at, project.length - 1) ? first : rest).join(' ')}]`)
    const speed = base === undefined ? undefined : speedFor(base)
    const text = sampleTrackText(sample, { name, notes: '<' + bars.join(' ') + '>', orbit, speed, ...layout() })
    appendTracks([{ name, synth: sample, orbit, text, controls: { gain: 0.8, pan: 0.5, ...speed === undefined ? {} : { speed } } }])
  }

  /** Replace every bar of a step-grid track in one revision. Bars on another grid are resampled to the track's. */
  function replaceNotes(index: number, bars: readonly { tokens: readonly string[], values?: readonly number[] }[]) {
    requireClean()
    if (bars.length !== project.length) throw new RangeError(`Give notes for all ${project.length} bars.`)
    const next = candidate(bars.map((item, i) => ({ track: index, bar: i, notes: item.tokens, velocities: item.values })),
      project.tracks.map(identity))
    if (!next) return cancel()
    commit(next, index, 'notes', { at: bar })
  }

  /**
   * Every track that plays one sound plays another instead, as one revision. Only the names inside .s() change, so an
   * own sample keeps its tracks when it is renamed.
   */
  function renameSound(from: string, to: string) {
    requireClean()
    if (!isSound(to)) throw new RangeError('Choose a name for your sample.')
    const using = project.tracks.flatMap((track, i) => track.synth === from ? [i] : [])
    if (!using.length || from === to) return cancel()
    const patches = using.map(i => {
      const { sound } = project.tracks[i]
      const quote = project.source[sound.start]
      return { start: sound.start, end: sound.end, text: quote + to + quote }
    })
    const next = attempt(applyPatches(project.source, patches), project.tracks.map(identity))
    const same = next.tracks.length === project.tracks.length && next.tracks.every((track, i) => using.includes(i)
      ? track.synth === to : next.source.slice(track.start, track.end) === project.source.slice(project.tracks[i].start, project.tracks[i].end))
    if (!same) unsafe()
    commit(next, using.includes(selected) ? selected : using[0], 'control')
  }

  // A track's bars move to a grid of 16 or 32 steps. Each bar is written again, with its notes in place.
  function setResolution(index: number, count: number) {
    requireClean()
    const bars = grid(index)
    if (!(resolutions as readonly number[]).includes(count)) throw new RangeError('Use 16 or 32 steps.')
    if (bars[0].steps.length === count) return
    const patches = bars.flatMap((value, i) => {
      try {
        const tokens = resample(value.steps.map(step => step.note), count)
        const patches = [{ start: value.start, end: value.end, text: `[${tokens.join(' ')}]` }]
        const levels = value.velocity
        if (levels) {
          const values = resampleLevels(velocitiesOf(value), count)
          patches.push({ start: levels.start, end: levels.end, text: `[${velocityTokens(tokens, values).join(' ')}]` })
        }
        return patches
      } catch (error) {
        throw new RangeError((error as Error).message.replace('Bar notes', `Notes in bar ${i + 1}`))
      }
    })
    const next = attempt(applyPatches(project.source, patches), project.tracks.map(identity))
    if (next.tracks[index].grid?.[0].steps.length !== count) unsafe()
    commit(next, index, 'notes', { at: bar })
  }

  // Every track on the step grid gains empty bars at its end or loses its last bars.
  // Rules keep their text. Each track's clip IDs follow its bars.
  function setLength(count: number) {
    requireClean()
    if (!Number.isInteger(count) || count < 1 || count > maxBars) throw new RangeError(`Use 1 to ${maxBars} bars.`)
    const { tracks, source, length } = project
    if (count === length) return
    const patches = tracks.flatMap(track => [
      ...track.grid ? lengthPatches(track.grid, count) : [],
      ...track.grid && track.velocity ? lengthPatches(track.grid.map(bar => bar.velocity!), count) : [],
      // Sounds that change along the song keep their places, and new bars go on with the last one.
      ...Object.values(track.controls).flatMap(({ bars, start, end }) =>
        bars ? [{ start, end, text: written(resized(bars, length, count), source[track.literal.start]) }] : []),
      ...track.sounds ? [{ start: track.sound.start + 1, end: track.sound.end - 1, text: soundText(resized(track.sounds, length, count)) }] : [],
    ])
    const ids = tracks.map(track => ({ ...identity(track), clips: Array.from({ length: count }, (_, i) => track.clips[i] ?? newId()) }))
    const next = attempt(applyPatches(source, patches), ids)
    if (next.length !== count || next.tracks.some((track, i) => !!track.grid !== !!tracks[i].grid)) unsafe('tracks')
    commit(next, selected, 'code')
  }

  // A track leaves with its name comment and the comma that separates it from its neighbour.
  function removeTrack(index: number) {
    requireClean()
    track(index)
    const { tracks, source, root } = project
    if (tracks.length === 1 || root.open === undefined) throw new RangeError('A project keeps at least one track.')
    let span: Span = { start: tracks[index - 1]?.end, end: tracks[index].end }
    if (index === 0) {
      const comma = skipTrivia(source, tracks[0].end)
      if (source[comma] !== ',') unsafe('tracks')
      // Keep the line break after stack( and drop the blank lines after the comma.
      const keep = /^[ \t]*\r?\n/.exec(source.slice(root.open))?.[0] ?? ''
      const after = source.slice(comma + 1)
      const skip = /^([ \t]*\r?\n)*/.exec(after)![0] || /^[ \t]*/.exec(after)![0]
      span = { start: root.open + keep.length, end: comma + 1 + skip.length }
    }
    const kept = tracks.map((_, i) => i).filter(i => i !== index)
    const next = attempt(applyPatches(source, [{ ...span, text: '' }]), kept.map(i => identity(tracks[i])))
    if (!structural(next, kept)) unsafe('tracks')
    commit(next, Math.min(index, kept.length - 1), 'code')
  }

  /** A track moves to another place among the tracks, with its name. Every track keeps its text, its bus and its ID. */
  function moveTrack(from: number, to: number) {
    requireClean()
    track(from)
    track(to)
    if (from === to) return
    const { tracks, source, root } = project
    const order = tracks.map((_, i) => i).filter(i => i !== from)
    order.splice(to, 0, from)
    let next: Score | undefined
    // A heading above several tracks stays where it is, unless it would then name another track.
    for (const whole of [false, true]) {
      const text = reorder(source, tracks, root.open!, order, whole)
      if (text === undefined) return unsafe('tracks')
      const moved = attempt(text, order.map(i => identity(tracks[i])))
      if (!structural(moved, order)) continue
      next = moved
      break
    }
    if (!next) return unsafe('tracks')
    commit(next, to, 'code')
  }

  // A velocity edit writes numbers into the .velocity() call. The call appears with the
  // first softer note and leaves again when every note of the track plays at 1.
  function setVelocity(index: number, at: number, values: readonly number[]) {
    requireClean()
    const tokens = stepsAt(index, at)
    if (values.length !== tokens.length || values.some(value => !(value >= 0 && value <= 1))) {
      throw new RangeError('Use velocities from 0 to 1.')
    }
    const before = velocitiesAt(index, at)
    // Only changed values are rounded, so a number typed in Code keeps its digits.
    const levels = values.map((value, i) => value === before[i] ? value : roundLevel(value))
    if (tokens.every((token, i) => !isOnset(token) || before[i] === levels[i])) return cancel()
    const voice = project.tracks[index]
    const ids = project.tracks.map(identity)
    const all = grid(index).map((bar, i) => ({ tokens: bar.steps.map(step => step.note), values: i === at ? levels : velocitiesOf(bar) }))
    let next: Score | undefined
    if (voice.velocity && full(all)) {
      for (const tidy of [true, false]) {
        try {
          const removed = score(applyPatches(project.source, [removal(project.source, voice.velocity.call, tidy)]), project, ids)
          if (!removed.tracks[index].velocity && removed.tracks[index].grid) {
            next = removed
            break
          }
        } catch (error) {
          if (!tidy) throw error
        }
      }
    } else next = candidate([{ track: index, bar: at, notes: tokens, velocities: levels }], ids)
    const after = next?.tracks[index].grid?.[at]
    if (!next || !after || tokens.some((token, i) => isOnset(token) && velocitiesOf(after)[i] !== levels[i])) unsafe()
    commit(next!, index, 'notes', { from: { track: index, bar: at }, at })
  }

  // A device that changes along the song keeps its other sounds. The dial moves the one in the bar on show.
  function setControl(index: number, key: Parameter, value: number, at = bar) {
    setControls(index, { [key]: scoped(key, bound(track(index), key, value), track(index), project, at) }, key)
  }

  // A sample's start stays before its end, since SuperDough cannot play one that ends first. Each moves the other's limit.
  function bound(track: Track, key: Parameter, value: number) {
    const step = 10 ** -control(key).digits
    if (key === 'begin') return Math.min(value, (track.controls.end?.value ?? 1) - step)
    if (key === 'end') return Math.max(value, (track.controls.begin?.value ?? 0) + step)
    return value
  }

  function controlAt(index: number, key: Parameter) {
    if (preview?.index === index && preview.control === key) return preview.value
    const arg = project.tracks[index]?.controls[key]
    return arg && valueAt(arg, bar)
  }

  // A missing control starts from the given value. Release writes the call if the dial moved.
  function beginControl(index: number, key: Parameter, start?: number) {
    requireClean()
    cancel()
    const item = control(key)
    const original = track(index)
    const written = original.controls[key]
    // Playback can move the bar on show while the dial turns.
    const at = bar
    const initial = written ? valueAt(written, at) : start
    if (initial === undefined) throw new RangeError(`This track has no .${key}() call.`)
    const gesture: Preview = { index, control: key, value: initial, tracks: [...project.tracks] }
    preview = gesture
    return {
      initial,
      move(value: number) {
        const next = quantize(item, bound(original, key, value))
        if (preview !== gesture || gesture.value === next) return
        validate(item, next)
        // Always start from the applied pattern. A long drag never grows the chain.
        const all = scoped(key, next, original, project, at)
        gesture.tracks[index] = written && next === initial ? original : {
          ...original, dial: key,
          pattern: original.pattern[key](argument({ value: next, bars: typeof all === 'number' ? undefined : [...all] })),
        }
        gesture.value = next
        changed('preview')
      },
      finish() {
        if (preview !== gesture) return
        try {
          if (gesture.value !== initial) setControl(index, key, gesture.value!, at)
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
    const restored: Restored = { index: revision.index, bar: revision.bar, kind: edit.kind }
    if (edit.control) restored.control = edit.control
    return restored
  }

  return {
    get project() { return project },
    get selected() { return selected },
    get draft() { return draft },
    get dirty() { return dirty() },
    get audibleTracks() { return preview?.tracks ?? project.tracks },
    get canUndo() { return !dirty() && past.length > 0 },
    get canRedo() { return !dirty() && future.length > 0 },
    /** A control's applied value in the bar on show, or the value a gesture is auditioning. */
    controlAt,
    /** The sound a track plays in the bar on show. */
    soundOf: (index: number) => project.tracks[index] ? soundAt(project.tracks[index], bar) : '',
    /** The control a gesture is auditioning on a track, if any. */
    dialAt(index: number) {
      return preview?.index === index && preview.control && preview.value !== undefined
        ? { control: preview.control, value: preview.value } : undefined
    },
    /** The velocity of each step in one bar, from 0 to 1, including a pending audition. Only steps that start a note use theirs. */
    velocitiesAt(index: number, at: number) {
      return preview?.velocities && preview.index === index && preview.bar === at ? [...preview.velocities] : velocitiesAt(index, at)
    },
    /** The notes of one bar, including a pending audition. */
    notesAt(index: number, at: number) {
      return preview?.notes && preview.index === index && preview.bar === at ? preview.notes : stepsAt(index, at)
    },
    get cue() { return cue },
    /** The bar shown on the keys and in the piano roll. Playback keeps its own cue. */
    get bar() { return bar },
    focusBar(at: number) {
      if (Number.isInteger(at) && at >= 0 && at < project.length) bar = at
    },
    open, snapshot, rename, setTempo, select, setCue, setDraft, applyDraft, revert: () => setDraft(project.source),
    setControl, setControls, setSound, renameSound, addTrack, addSampleTrack, appendTracks, replaceNotes, layout, removeTrack, moveTrack, setLength, setResolution, beginControl, setNotes, setVelocity, moveBar, beginNotes, cancel,
    undo: () => restore(past, future, 'before'),
    redo: () => restore(future, past, 'after'),
  }
}

export type Session = ReturnType<typeof createSession>
