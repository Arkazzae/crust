import { score, type Score } from '../audio/score.ts'
import { noteName, velocityCall } from '../project/grid.ts'
import { instrument, trackText, type Instrument } from '../project/instruments.ts'
import { maxBars } from '../project/read.ts'
import type { ParsedMidi, ParsedNote } from './midi.ts'
import { emptyCounts, placeChanges, placeNotes, stepsFor, type TimedNote } from './place.ts'

export type ArrangedTrack = { name: string, instrument: string, notes: number, steps: number }
export type Arrangement = {
  title: string
  source: string
  /** The scored source, ready to open. */
  project: Score
  bpm: number
  bars: number
  tracks: ArrangedTrack[]
  /** What the grid could not hold, in plain sentences. */
  changes: string[]
  /** Notes in the file, and notes that play at their written time, length and pitch. */
  total: number
  exact: number
}

// General MIDI program families, by their first program number.
const families: [number, string][] = [
  [0, 'keys'], [8, 'bell'], [16, 'pad'], [24, 'pluck'], [32, 'bass'], [40, 'pad'], [56, 'saw'],
  [64, 'lead'], [88, 'pad'], [104, 'pluck'], [112, 'bell'], [120, 'hat'],
]
const drums = 9
const most = 8

const plural = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`

// Without a program change, a track's name is the best hint, as in "Sub Bass" or "Cloud Pad".
const hints: [RegExp, string][] = [
  [/kick|drum|perc/i, 'kick'], [/hat|cymbal|noise/i, 'hat'], [/bass/i, 'bass'], [/pad|string|choir/i, 'pad'],
  [/lead/i, 'lead'], [/pluck|guitar|harp/i, 'pluck'], [/bell|mallet|vibe/i, 'bell'], [/saw|brass/i, 'saw'],
]

function instrumentFor(channel: number, program: number | undefined, name: string) {
  if (channel === drums) return instrument('kick')
  if (program === undefined) return instrument(hints.find(([pattern]) => pattern.test(name))?.[1] ?? 'keys')
  return instrument([...families].reverse().find(([first]) => program >= first)![1])
}

function cleanName(text: string, fallback: string) {
  return text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64) || fallback
}

/** One channel of one track of a MIDI file. */
export type Part = { label: string, channel: number, program?: number, notes: ParsedNote[] }

/** Each channel of each track becomes a part. Format 0 keeps every channel in one track. */
export function partsOf(midi: ParsedMidi): Part[] {
  const programs = new Map<number, number>()
  for (const track of midi.tracks) for (const [channel, program] of track.programs) if (!programs.has(channel)) programs.set(channel, program)
  const parts = midi.tracks.flatMap(track => {
    const channels = [...new Set(track.notes.map(note => note.channel))].sort((a, b) => a - b)
    return channels.map(channel => ({
      label: channels.length > 1 || !track.name ? '' : track.name,
      channel,
      program: track.programs.get(channel) ?? programs.get(channel),
      notes: track.notes.filter(note => note.channel === channel),
    }))
  })
  if (!parts.some(part => part.notes.length)) throw new RangeError('This MIDI file has no notes.')
  return parts
}

/** How a part is named in a menu. */
export function partName(part: Part) {
  const kind = instrumentFor(part.channel, part.program, part.label)
  return `${cleanName(part.label, part.channel === drums ? 'Drums' : kind.name)} · channel ${part.channel + 1} · ${plural(part.notes.length, 'note')}`
}

// Keep the parts with the most notes when the file has more than there is room for.
function keepParts(parts: Part[], room: number, changes: string[]) {
  if (parts.length <= room) return parts
  const kept = new Set([...parts].sort((a, b) => b.notes.length - a.notes.length).slice(0, room))
  const left = parts.filter(part => !kept.has(part))
  changes.push(`Kept the ${plural(room, 'part')} with the most notes. ${plural(left.length, 'part')} with `
    + `${plural(left.reduce((sum, part) => sum + part.notes.length, 0), 'note')} left out.`)
  return parts.filter(part => kept.has(part))
}

// Positions in thirty-second notes. A tick that falls between them counts as moved.
function timing(midi: ParsedMidi) {
  const unit = midi.division / 8
  const timed = (note: ParsedNote): TimedNote => {
    const start = Math.round(note.tick / unit)
    return { pitch: note.pitch, velocity: note.velocity, start, end: Math.max(start + 1, Math.round((note.tick + note.duration) / unit)) }
  }
  // A 16-step grid moves a note that starts or ends between sixteenths.
  const moved = (part: Part, count: number) => part.notes.filter(note => {
    const per = unit * 32 / count
    const start = Math.round(note.tick / per) * per
    const end = Math.max(start + per, Math.round((note.tick + note.duration) / per) * per)
    return Math.abs(note.tick - start) > 1 || Math.abs(note.tick + note.duration - end) > 1
  }).length
  return { unit, timed, moved }
}

// Count the notes that play as written, by comparing the file with the events Strudel produces.
function exactNotes(parts: Part[], tracks: Score['tracks'], midi: ParsedMidi) {
  const bar = midi.division * 4
  const playing = new Map<string, number>()
  tracks.forEach((track, i) => {
    for (const event of track.events) {
      const key = `${i}:${event.note}:${Math.round(event.start * bar)}:${Math.round(event.duration * bar)}`
      playing.set(key, (playing.get(key) ?? 0) + 1)
    }
  })
  let exact = 0
  parts.forEach((part, i) => {
    for (const note of part.notes) {
      const key = `${i}:${noteName(note.pitch)}:${note.tick}:${note.duration}`
      const left = playing.get(key) ?? 0
      if (left) {
        exact++
        playing.set(key, left - 1)
      }
    }
  })
  return exact
}

// The tempo a file asks for, and the sentence when the project plays at another.
function fileTempo(midi: ParsedMidi) {
  return midi.tempos[0]?.bpm ?? 120
}

function extras(midi: ParsedMidi, parts: Part[], changes: string[]) {
  const ignored = midi.tracks.reduce((sum, track) => sum + track.ignored, 0)
  if (ignored) changes.push(`${plural(ignored, 'pitch bend, controller or other message', 'pitch bends, controllers and other messages')} left out.`)
  if (parts.some(part => part.channel === drums)) changes.push('Drums on channel 10 play on the Pulse Drum synth. The Browser has sampled drums to swap in.')
}

/** Turn a parsed MIDI file into a Crust project: tempo, step-grid tracks and the changes the grid made. */
export function arrangeMidi(midi: ParsedMidi, title: string): Arrangement {
  const changes: string[] = []
  let parts = partsOf(midi)
  const total = parts.reduce((sum, part) => sum + part.notes.length, 0)
  parts = keepParts(parts, most, changes)

  // One tempo for the whole project, rounded so a tempo Crust wrote comes back the same.
  const first = fileTempo(midi)
  const cpm = Math.min(50, Math.max(11.25, Math.round(first / 4 * 100) / 100))
  const bpm = cpm * 4
  const tempos = new Set(midi.tempos.map(tempo => tempo.bpm.toFixed(2)))
  if (tempos.size > 1) changes.push(`Plays at ${+bpm.toFixed(2)} BPM throughout. The file changes tempo ${plural(tempos.size - 1, 'time')}.`)
  if (Math.abs(bpm - first) > 0.02) changes.push(`The tempo of ${Math.round(first)} BPM became ${bpm} BPM, the ${bpm > first ? 'slowest' : 'fastest'} Crust plays.`)
  const meter = midi.meters.find(item => item.numerator !== 4 || item.denominator !== 4)
  if (meter) changes.push(`Counted in 4/4 bars. The file uses ${meter.numerator}/${meter.denominator}.`)

  // Loops, not spreads: a file may hold 200,000 notes.
  const { timed, moved } = timing(midi)
  let last = 0
  for (const part of parts) for (const note of part.notes) last = Math.max(last, timed(note).start)
  let bars = Math.floor(last / 32) + 1
  if (bars > maxBars) {
    const later = parts.reduce((sum, part) => sum + part.notes.filter(note => timed(note).start >= maxBars * 32).length, 0)
    changes.push(`Kept the first ${maxBars} bars. ${plural(later, 'later note')} left out.`)
    bars = maxBars
  }

  const counts = { ...emptyCounts(), moved: 0 }
  const used = new Set<string>()
  const written = parts.map((part, index) => {
    const kind = instrumentFor(part.channel, part.program, part.label)
    const base = cleanName(part.label, part.channel === drums ? 'Drums' : kind.name)
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 60)} ${n}`
    used.add(name)
    return partText(part, kind, name, index + 1, { bars, timed, moved, counts, indent: '  ', eol: '\n' })
  })
  // Notes past the last bar are already counted above.
  changes.push(...placeChanges({ ...counts, later: 0 }, bars))
  extras(midi, parts, changes)

  const name = cleanName(title, 'Untitled').slice(0, 80)
  const source = `// ${name}\nsetcpm(${cpm})\n\nstack(\n  ${written.map(item => item.text).join(',\n\n  ')}\n)\n`
  const project = score(source)
  if (project.length !== bars || project.tracks.some(track => !track.grid)) {
    throw new Error('Crust could not arrange this MIDI file as step-grid tracks.')
  }
  const exact = exactNotes(parts, project.tracks, midi)
  return { title: name, source, project, bpm, bars, tracks: written.map(item => item.track), changes, total, exact }
}

type Fit = {
  bars: number, timed: (note: ParsedNote) => TimedNote, moved: (part: Part, count: number) => number,
  counts: ReturnType<typeof emptyCounts> & { moved: number }, indent: string, eol: string, count?: number,
}

// A part's bars on its grid. A part uses sixteen steps when every note starts and ends on a sixteenth, unless the grid
// is given. Velocities are measured against the part's loudest note, and the instrument's volume keeps synths balanced.
function partBars(part: Part, fit: Fit) {
  const notes = part.notes.map(fit.timed)
  const count = fit.count ?? stepsFor(notes)
  fit.counts.moved += fit.moved(part, count)
  const bars = placeNotes(notes, fit.bars, count, fit.counts, true)
  const soft = bars.some(bar => bar.values.some(value => value !== 1))
  return { bars, count, notes: '<' + bars.map(bar => `[${bar.tokens.join(' ')}]`).join(' ') + '>', soft }
}

function partText(part: Part, kind: Instrument, name: string, orbit: number, fit: Fit) {
  const { bars, count, notes, soft } = partBars(part, fit)
  const text = trackText(kind, {
    name, orbit, indent: fit.indent, eol: fit.eol, notes, velocity: soft ? velocityCall(bars) : '',
  })
  return { text, track: { name, instrument: kind.name, notes: part.notes.length, steps: count } as ArrangedTrack }
}

/** New tracks for an open project, ready for the session to append in one revision. */
export type Addition = {
  title: string
  tracks: (ArrangedTrack & { text: string, synth: string, orbit: number, controls: Instrument['controls'] })[]
  changes: string[]
  total: number
  exact: number
  bpm: number
  bars: number
}

/**
 * Add the parts of a MIDI file to an open project as step-grid tracks. The project keeps its tempo and length.
 * Only as many parts as there is room for join, the ones with the most notes first.
 */
export function arrangeInto(midi: ParsedMidi, project: Score, title: string, indent = '  ', eol = '\n'): Addition {
  const changes: string[] = []
  const room = 8 - project.tracks.length
  if (room <= 0) throw new RangeError('A project holds up to eight tracks. Remove one to add the parts of a MIDI file.')
  let parts = partsOf(midi).filter(part => part.notes.length)
  const total = parts.reduce((sum, part) => sum + part.notes.length, 0)
  parts = keepParts(parts, room, changes)
  const counted = parts.reduce((sum, part) => sum + part.notes.length, 0)
  const first = fileTempo(midi)
  if (Math.abs(first - project.bpm) > 0.02) {
    changes.push(`Plays at the project's ${+project.bpm.toFixed(2)} BPM. The file asks for ${+first.toFixed(2)} BPM.`)
  }
  const { timed, moved } = timing(midi)
  const counts = { ...emptyCounts(), moved: 0 }
  const names = new Set(project.tracks.map(track => track.name))
  // superdough plays a track without .orbit() on orbit 1.
  const orbits = new Set(project.tracks.map(track => track.controls.orbit?.value ?? 1))
  const tracks = parts.map(part => {
    const kind = instrumentFor(part.channel, part.program, part.label)
    const base = cleanName(part.label, part.channel === drums ? 'Drums' : kind.name)
    let name = base
    for (let n = 2; names.has(name); n++) name = `${base.slice(0, 60)} ${n}`
    names.add(name)
    const orbit = Array.from({ length: 16 }, (_, i) => i).find(i => !orbits.has(i)) ?? 0
    orbits.add(orbit)
    const { text, track } = partText(part, kind, name, orbit, { bars: project.length, timed, moved, counts, indent, eol })
    return { ...track, text, synth: kind.synth, orbit, controls: kind.controls }
  })
  changes.push(...placeChanges(counts, project.length))
  extras(midi, parts, changes)
  // Score the new tracks on their own to count the notes that play as written.
  const alone = score(`stack(\n  ${tracks.map(track => track.text.replaceAll(eol + indent, '\n  ')).join(',\n\n  ')}\n)\n`)
  const exact = exactNotes(parts, alone.tracks, midi)
  if (exact > counted) throw new Error('Crust could not arrange this MIDI file as step-grid tracks.')
  return { title: cleanName(title, 'Untitled').slice(0, 80), tracks, changes, total, exact, bpm: project.bpm, bars: project.length }
}

/** New bars for one track, from one part of a MIDI file, on the track's own grid. */
export type Replacement = {
  title: string
  part: number
  parts: string[]
  bars: { tokens: string[], values: number[] }[]
  count: number
  changes: string[]
  total: number
  exact: number
  bpm: number
}

/** Replace a track's notes with one part of a MIDI file, by default the part with the most notes. */
export function arrangeTrack(midi: ParsedMidi, project: Score, index: number, title: string, choice?: number): Replacement {
  const track = project.tracks[index]
  if (!track?.grid) throw new RangeError('This track uses a rule outside the step grid. Edit it in Code.')
  const all = partsOf(midi).filter(part => part.notes.length)
  const part = choice ?? all.reduce((best, item, i) => item.notes.length > all[best].notes.length ? i : best, 0)
  if (!all[part]) throw new RangeError('Choose a part of the MIDI file.')
  const changes: string[] = []
  const first = fileTempo(midi)
  if (Math.abs(first - project.bpm) > 0.02) {
    changes.push(`Plays at the project's ${+project.bpm.toFixed(2)} BPM. The file asks for ${+first.toFixed(2)} BPM.`)
  }
  const { timed, moved } = timing(midi)
  const counts = { ...emptyCounts(), moved: 0 }
  const count = track.grid[0].steps.length
  const { bars, notes } = partBars(all[part], { bars: project.length, timed, moved, counts, indent: '', eol: '\n', count })
  changes.push(...placeChanges(counts, project.length))
  if (count === 16 && stepsFor(all[part].notes.map(timed)) === 32) {
    changes.push(`${track.name} has 16 steps a bar. Set its Grid to 32 in the Inspector for finer timing.`)
  }
  const ignored = midi.tracks.reduce((sum, item) => sum + item.ignored, 0)
  if (ignored) changes.push(`${plural(ignored, 'pitch bend, controller or other message', 'pitch bends, controllers and other messages')} left out.`)
  const alone = score(`note("${notes}")${bars.some(bar => bar.values.some(value => value !== 1)) ? velocityCall(bars) : ''}.s("sine")\n`)
  const exact = exactNotes([all[part]], alone.tracks, midi)
  return {
    title: cleanName(title, 'Untitled').slice(0, 80), part, parts: all.map(partName),
    bars: bars.map(({ tokens, values }) => ({ tokens, values })), count, changes, total: all[part].notes.length, exact, bpm: project.bpm,
  }
}
