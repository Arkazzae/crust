import { level, type Span, type Track } from './read.ts'

/** A step, marked while a take that is still recording plays there. */
export type Step = Span & { note: string, taken?: boolean }
export type Token = Span & { text: string }
/** One bar of notes, and its velocity steps when the track has a .velocity() call. */
export type Bar = Span & { steps: Step[], velocity?: Span & { steps: Token[] } }
export type Patch = Span & { text: string }

export const rest = '~'
/** Holds the note before it for one more step. */
export const hold = '_'
export const lowest = 24
export const highest = 107
/** Steps a bar can have: sixteenths or thirty-second notes. */
export const resolutions = [16, 32] as const
/** Steps in each bar of a new track. */
export const resolution = 16
/** Tones in one chord. */
export const chordLimit = 4
const names = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const offsets: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const pitch = /^[a-g][#b]?[0-8]$/i

export function isPitch(text: string) {
  return pitch.test(text)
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

/** One step token for some pitches, lowest first: a rest, a pitch or a chord such as [c4,e4,g4]. */
export function chordOf(pitches: readonly string[]) {
  const unique = new Map<number, string>()
  for (const note of pitches) if (!unique.has(midi(note))) unique.set(midi(note), note.toLowerCase())
  const sorted = [...unique].sort((a, b) => a[0] - b[0]).map(([, note]) => note)
  return !sorted.length ? rest : sorted.length === 1 ? sorted[0] : `[${sorted.join(',')}]`
}

/** The pitches a step starts: none for a rest or a hold. */
export function pitchesOf(token: string) {
  if (token.startsWith('[')) return token.slice(1, -1).split(',').map(note => note.trim().toLowerCase())
  return isPitch(token) ? [token.toLowerCase()] : []
}

/** A step token in its stored form, or undefined when Studio cannot edit it. */
export function normalize(token: string) {
  if (token === rest || token === hold) return token
  if (isPitch(token)) return token.toLowerCase()
  const chord = /^\[([^[\]]*)\]$/.exec(token)
  if (!chord) return
  const notes = chord[1].split(',').map(note => note.trim())
  if (notes.length < 2 || notes.length > chordLimit || !notes.every(isPitch)) return
  const text = chordOf(notes)
  return pitchesOf(text).length === notes.length ? text : undefined
}

/** Parts of a pattern at one nesting level: bracketed groups, or tokens separated by spaces. */
function split(text: string, groups: boolean) {
  const parts: { index: number, text: string }[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? ' '
    if (char === '<' || char === '>') return
    if (depth === 0 && /\s/.test(char)) {
      if (start >= 0) parts.push({ index: start, text: text.slice(start, i) })
      start = -1
      continue
    }
    if (start < 0) {
      if (groups && char !== '[') return
      start = i
    }
    if (char === '[') depth++
    else if (char === ']' && --depth < 0) return
    if (groups && depth === 0) {
      parts.push({ index: start, text: text.slice(start, i + 1) })
      start = -1
    }
  }
  return depth ? undefined : parts
}

/** The bracketed bars inside <…>, with their offsets in the pattern. */
function barsOf(notes: string) {
  const outer = /^(\s*<)([^<>]*)>\s*$/.exec(notes)
  if (!outer) return
  return split(outer[2], true)?.map(group => ({ index: outer[1].length + group.index, text: group.text }))
}

export type Note = { step: number, length: number, pitches: string[] }

/** The notes of a bar: the step each starts on, how many steps it lasts and its pitches. */
export function notesIn(tokens: readonly string[]): Note[] {
  const notes: Note[] = []
  tokens.forEach((token, step) => {
    if (token === hold && notes.at(-1) && notes.at(-1)!.step + notes.at(-1)!.length === step) notes.at(-1)!.length++
    else if (pitchesOf(token).length) notes.push({ step, length: 1, pitches: pitchesOf(token) })
  })
  return notes
}

/** The tokens for notes in a bar. A note ends where the next one starts or the bar ends. */
export function tokensFor(notes: readonly Note[], count: number) {
  const tokens = Array<string>(count).fill(rest)
  const sorted = notes.filter(note => note.pitches.length && note.step >= 0 && note.step < count)
    .sort((a, b) => a.step - b.step)
  sorted.forEach((note, i) => {
    const end = Math.min(count, note.step + Math.max(1, note.length), sorted[i + 1]?.step ?? count)
    tokens[note.step] = chordOf(note.pitches)
    for (let step = note.step + 1; step < end; step++) tokens[step] = hold
  })
  return tokens
}

/** The note sounding at a step, if any. */
export function noteAt(tokens: readonly string[], step: number) {
  return notesIn(tokens).find(note => step >= note.step && step < note.step + note.length)
}

/** Move a step token by semitones. Rests and holds stay. */
export function transposeToken(token: string, shift: number) {
  const notes = pitchesOf(token)
  if (!notes.length) return token
  if (notes.some(note => midi(note) + shift < lowest || midi(note) + shift > highest)) {
    throw new RangeError('Keep notes between C1 and B7.')
  }
  return chordOf(notes.map(note => noteName(midi(note) + shift)))
}

// Move pitches by semitones, as far as the keyboard allows.
export function shifted(pitches: readonly string[], delta: number) {
  const values = pitches.map(midi)
  const by = Math.max(lowest - Math.min(...values), Math.min(highest - Math.max(...values), delta))
  return values.map(value => noteName(value + by))
}

/** A bar's tokens with one note added or replaced. The note keeps its length up to the next note. */
export function withNote(tokens: readonly string[], note: Note, from = note.step) {
  return tokensFor([...notesIn(tokens).filter(other => other.step !== from), note], tokens.length)
}

/** A bar's tokens without the note that starts at a step. */
export function withoutNote(tokens: readonly string[], step: number) {
  return tokensFor(notesIn(tokens).filter(note => note.step !== step), tokens.length)
}

/** Lengthen or shorten a note by steps, up to the next note or the end of the bar. */
export function resized(tokens: readonly string[], note: Note, delta: number) {
  const next = notesIn(tokens).find(other => other.step > note.step)
  const length = Math.max(1, Math.min((next?.step ?? tokens.length) - note.step, note.length + delta))
  return length === note.length ? undefined : withNote(tokens, { ...note, length })
}

/** Each bar's text with its spacing collapsed, to match bars across edits. */
export function barTexts(notes: string) {
  return barsOf(notes)?.map(group => group.text.slice(1, -1).trim().replace(/\s+/g, ' ')) ?? []
}

/** Whether a step token starts a note. */
export function isOnset(token: string) {
  return pitchesOf(token).length > 0
}

/** A velocity on the grid: two decimals from 0 to 1. */
export function roundLevel(value: number) {
  return Math.round(Math.max(0, Math.min(1, value)) * 100) / 100
}

/** A bar's velocity for each step. A step without a number reads 1. */
export function velocitiesOf(bar: Bar) {
  return bar.steps.map((_, i) => level(bar.velocity?.steps[i].text ?? '') ?? 1)
}

// A value read from the source keeps up to four decimals. Anything else is written with two.
function levelText(value = 1) {
  const text = String(value)
  return /^(0|1)(\.\d{1,4})?$/.test(text) && level(text) === value ? text : String(roundLevel(value))
}

/** Velocity tokens for a bar: a number on each step that starts a note, a rest elsewhere. */
export function velocityTokens(tokens: readonly string[], values: readonly number[]) {
  return tokens.map((token, i) => isOnset(token) ? levelText(values[i]) : rest)
}

/** Whether every note in these bars plays at full velocity, so the track needs no .velocity() call. */
export function full(bars: readonly { tokens: readonly string[], values: readonly number[] }[]) {
  return bars.every(bar => bar.tokens.every((token, i) => !isOnset(token) || (bar.values[i] ?? 1) === 1))
}

/** One bar's velocities as a group of steps. */
export function velocityBar(bar: { tokens: readonly string[], values: readonly number[] }) {
  return `[${velocityTokens(bar.tokens, bar.values).join(' ')}]`
}

/** A .velocity() call for whole bars, quoted like the note pattern. */
export function velocityCall(bars: readonly { tokens: readonly string[], values: readonly number[] }[], quote = '"') {
  return `.velocity(${quote}<${bars.map(velocityBar).join(' ')}>${quote})`
}

// Write the velocity of each note that starts in the bar. A number equal in value stays as typed.
// A step that no longer starts a note becomes a rest, and other steps keep their text.
export function velocityPatches(bar: Bar, tokens: readonly string[], values: readonly number[]): Patch[] {
  const steps = bar.velocity?.steps
  if (!steps || steps.length !== tokens.length) throw new RangeError('Velocity steps do not match the notes.')
  return tokens.flatMap((token, i) => {
    const step = steps[i]
    if (!isOnset(token)) return isOnset(bar.steps[i].note) && step.text !== rest ? [{ start: step.start, end: step.end, text: rest }] : []
    const value = values[i] ?? 1
    const text = levelText(value)
    return level(step.text) === value || level(step.text) === level(text) ? [] : [{ start: step.start, end: step.end, text }]
  })
}

/** Velocities on a grid of 16 or 32 steps, the same way resample moves the notes. */
export function resampleLevels(values: readonly number[], count: number) {
  if (count === values.length) return [...values]
  if (count === values.length * 2) return values.flatMap(value => [value, 1])
  if (count * 2 !== values.length) throw new RangeError('Use 16 or 32 steps.')
  return Array.from({ length: count }, (_, i) => values[i * 2])
}

/** Move whole notes in a bar. Each note takes its velocity along. */
export function moveNotes(tokens: readonly string[], values: readonly number[], place: (note: Note) => Note) {
  const notes = notesIn(tokens).map(note => ({ from: note.step, note: place(note) }))
  const moved = Array<number>(tokens.length).fill(1)
  for (const { from, note } of notes) moved[note.step] = values[from] ?? 1
  return { tokens: tokensFor(notes.map(item => item.note), tokens.length), values: moved }
}

/**
 * One note of a bar, dragged to another step and pitch. A chord starts and ends together, so the whole chord changes
 * step while only the dragged pitch, a MIDI number, changes height. The note keeps its length up to the next one and
 * takes its velocity along. A copy leaves the original in place. Undefined where the note cannot land: on a pitch that
 * is already there or on a chord that is full.
 */
export function carried(tokens: readonly string[], values: readonly number[], from: { step: number, pitch: number },
  to: { step: number, pitch: number }, copy = false) {
  const notes = notesIn(tokens)
  const own = notes.find(note => note.step === from.step)
  if (!own || (copy && from.step === to.step && from.pitch === to.pitch)) return
  const moved = copy ? [noteName(to.pitch)] : own.pitches.map(name => midi(name) === from.pitch ? noteName(to.pitch) : name)
  const others = copy ? notes : notes.filter(note => note !== own)
  const met = others.find(note => note.step === to.step)
  const pitches = [...met?.pitches ?? [], ...moved]
  if (new Set(pitches.map(midi)).size < pitches.length || pitches.length > chordLimit) return
  const levels = [...values]
  if (!met) levels[to.step] = values[from.step]
  const kept = others.filter(note => note !== met)
    .map(note => note.step < to.step && note.step + note.length > to.step ? { ...note, length: to.step - note.step } : note)
  return { tokens: tokensFor([...kept, { step: to.step, length: met?.length ?? own.length, pitches }], tokens.length), values: levels }
}

// The velocity bars of a track, lined up with its note bars. A note needs a number at its start,
// because mini drops a note whose velocity is a rest. A number on another step is ignored.
function velocityBars(velocity: NonNullable<Track['velocity']>, grid: readonly Bar[]) {
  const groups = barsOf(velocity.text)
  if (groups?.length !== grid.length) return
  const base = velocity.literal.start + 1
  const bars: Bar['velocity'][] = []
  for (const [i, group] of groups.entries()) {
    const start = base + group.index
    const items = split(group.text.slice(1, -1), false)
    const notes = grid[i].steps
    if (items?.length !== notes.length) return
    const steps = items.map(item => ({
      text: item.text,
      start: start + 1 + item.index,
      end: start + 1 + item.index + item.text.length,
    }))
    if (steps.some((step, j) => level(step.text) === undefined && (step.text !== rest || isOnset(notes[j].note)))) return
    bars.push({ start, end: start + group.text.length, steps })
  }
  return bars
}

// Studio edits one shape: bracketed bars inside <…>, each with 16 or 32 steps.
// A step is a pitch, a chord, a hold (_) or a rest (~). A hold follows a note in its
// own bar, because a note cannot continue past ]. Every other rule stays read-only.
// A .velocity() call has the same bars and steps, with a number where each note starts.
export function readGrid(track: Pick<Track, 'notes' | 'literal' | 'controls' | 'velocity'>, length?: number): Bar[] | undefined {
  if (track.controls.fast || track.controls.slow) return
  const groups = barsOf(track.notes)
  if (!groups?.length || (length !== undefined && groups.length !== length)) return
  // The reader rejects escapes, so the literal's text starts one character after its quote.
  const base = track.literal.start + 1
  const grid: Bar[] = []
  for (const group of groups) {
    const start = base + group.index
    const items = split(group.text.slice(1, -1), false)
    if (!items || !(resolutions as readonly number[]).includes(items.length)) return
    if (grid.length && items.length !== grid[0].steps.length) return
    const steps = items.map(item => ({
      note: normalize(item.text) ?? '',
      start: start + 1 + item.index,
      end: start + 1 + item.index + item.text.length,
    }))
    try {
      checkNotes(steps.map(step => step.note), items.length)
    } catch {
      return
    }
    grid.push({ start, end: start + group.text.length, steps })
  }
  if (!track.velocity) return grid
  const levels = velocityBars(track.velocity, grid)
  return levels && grid.map((bar, i) => ({ ...bar, velocity: levels[i] }))
}

export function checkNotes(notes: readonly string[], count: number) {
  if (notes.length !== count) throw new RangeError(`Use ${count} steps in this bar.`)
  notes.forEach((note, i) => {
    if (normalize(note) === undefined) {
      throw new RangeError(`Use pitches with an octave, chords of up to ${chordLimit} notes such as [c4,e4,g4], holds (_) or rests (~).`)
    }
    if (note === hold && (i === 0 || notes[i - 1] === rest)) {
      throw new RangeError('A hold (_) continues the note before it in the same bar.')
    }
  })
}

// Replace only the tokens that differ. Spacing, comments and equal steps stay byte-identical.
export function barPatches(bar: Bar, notes: readonly string[]): Patch[] {
  checkNotes(notes, bar.steps.length)
  return bar.steps.flatMap((step, i) => {
    const text = normalize(notes[i])!
    return step.note === text ? [] : [{ start: step.start, end: step.end, text }]
  })
}

/** A bar's tokens on a grid of 16 or 32 steps. Going coarser refuses notes that start or end between steps. */
export function resample(tokens: readonly string[], count: number): string[] {
  if (count === tokens.length) return [...tokens]
  if (count === tokens.length * 2) return tokens.flatMap(token => [token, token === rest ? rest : hold])
  if (count * 2 !== tokens.length) throw new RangeError('Use 16 or 32 steps.')
  return Array.from({ length: count }, (_, i) => {
    const [first, second] = [tokens[i * 2], tokens[i * 2 + 1]]
    if (second === hold || (first === rest && second === rest)) return first
    throw new RangeError(`Bar notes start or end between sixteenth steps. Move them first or keep 32 steps.`)
  })
}

/** Patches that give a track a new number of bars: empty bars at the end, or its last bars removed. */
export function lengthPatches(grid: readonly (Span & { steps: readonly unknown[] })[], count: number): Patch[] {
  const last = grid.at(-1)!
  if (count === grid.length) return []
  if (count > grid.length) {
    const empty = '[' + Array(last.steps.length).fill(rest).join(' ') + ']'
    return [{ start: last.end, end: last.end, text: (' ' + empty).repeat(count - grid.length) }]
  }
  return [{ start: grid[count - 1].end, end: last.end, text: '' }]
}

export function applyPatches(source: string, patches: Patch[]) {
  const sorted = [...patches].sort((a, b) => b.start - a.start)
  sorted.forEach((patch, i) => {
    if (i && patch.end > sorted[i - 1].start) throw new RangeError('Overlapping source edits.')
  })
  return sorted.reduce((text, { start, end, text: value }) => text.slice(0, start) + value + text.slice(end), source)
}
