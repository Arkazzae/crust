import { score, type Score } from '../audio/score.ts'
import { chordLimit, highest, lowest, noteName, tokensFor, velocityCall, type Note } from '../project/grid.ts'
import { instrument, trackText } from '../project/instruments.ts'
import { maxBars } from '../project/read.ts'
import type { ParsedMidi, ParsedNote } from './midi.ts'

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

/** Turn a parsed MIDI file into a Crust project: tempo, step-grid tracks and the changes the grid made. */
export function arrangeMidi(midi: ParsedMidi, title: string): Arrangement {
  const changes: string[] = []
  const programs = new Map<number, number>()
  for (const track of midi.tracks) for (const [channel, program] of track.programs) if (!programs.has(channel)) programs.set(channel, program)

  // Each channel of each track becomes a part. Format 0 keeps every channel in one track.
  let parts = midi.tracks.flatMap(track => {
    const channels = [...new Set(track.notes.map(note => note.channel))].sort((a, b) => a - b)
    return channels.map(channel => ({
      label: channels.length > 1 || !track.name ? '' : track.name,
      channel,
      program: track.programs.get(channel) ?? programs.get(channel),
      notes: track.notes.filter(note => note.channel === channel),
    }))
  })
  const total = parts.reduce((sum, part) => sum + part.notes.length, 0)
  if (!total) throw new RangeError('This MIDI file has no notes.')
  if (parts.length > most) {
    const kept = new Set([...parts].sort((a, b) => b.notes.length - a.notes.length).slice(0, most))
    const left = parts.filter(part => !kept.has(part))
    changes.push(`Kept the ${most} parts with the most notes. ${plural(left.length, 'part')} with `
      + `${plural(left.reduce((sum, part) => sum + part.notes.length, 0), 'note')} left out.`)
    parts = parts.filter(part => kept.has(part))
  }

  // One tempo for the whole project, rounded so a tempo Crust wrote comes back the same.
  const first = midi.tempos[0]?.bpm ?? 120
  const cpm = Math.min(50, Math.max(11.25, Math.round(first / 4 * 100) / 100))
  const bpm = cpm * 4
  const tempos = new Set(midi.tempos.map(tempo => tempo.bpm.toFixed(2)))
  if (tempos.size > 1) changes.push(`Plays at ${+bpm.toFixed(2)} BPM throughout. The file changes tempo ${plural(tempos.size - 1, 'time')}.`)
  if (Math.abs(bpm - first) > 0.02) changes.push(`The tempo of ${Math.round(first)} BPM became ${bpm} BPM, the ${bpm > first ? 'slowest' : 'fastest'} Crust plays.`)
  const meter = midi.meters.find(item => item.numerator !== 4 || item.denominator !== 4)
  if (meter) changes.push(`Counted in 4/4 bars. The file uses ${meter.numerator}/${meter.denominator}.`)

  // Positions in thirty-second notes. A part uses sixteen steps when every note starts and ends on a sixteenth.
  const unit = midi.division / 8
  const place = (note: ParsedNote) => {
    const start = Math.round(note.tick / unit)
    return { start, end: Math.max(start + 1, Math.round((note.tick + note.duration) / unit)) }
  }
  // Loops, not spreads: a file may hold 200,000 notes.
  let last = 0
  for (const part of parts) for (const note of part.notes) last = Math.max(last, place(note).start)
  let bars = Math.floor(last / 32) + 1
  if (bars > maxBars) {
    const later = parts.reduce((sum, part) => sum + part.notes.filter(note => place(note).start >= maxBars * 32).length, 0)
    changes.push(`Kept the first ${maxBars} bars. ${plural(later, 'later note')} left out.`)
    bars = maxBars
  }

  const counts = { moved: 0, cut: 0, shortened: 0, dropped: 0, merged: 0, octave: 0 }
  const used = new Set<string>()
  const texts: string[] = []
  const tracks: ArrangedTrack[] = parts.map((part, index) => {
    const kind = instrumentFor(part.channel, part.program, part.label)
    const placed = part.notes.map(note => ({ note, ...place(note) }))
    const fine = placed.some(item => item.start % 2 || item.end % 2)
    const count = fine ? 32 : 16
    const per = fine ? 1 : 2
    counts.moved += placed.filter(({ note, start, end }) => Math.abs(note.tick - start * unit) > 1
      || Math.abs(note.tick + note.duration - end * unit) > 1).length

    // Tones that start on the same step form a chord. A step holds up to four, the loudest first.
    type Tone = { length: number, velocity: number, cut: boolean, octave: boolean }
    const steps = new Map<number, Map<number, Tone>>()
    for (const { note, start, end } of placed) {
      const step = start / per
      if (step >= bars * count) continue
      let pitch = note.pitch
      while (pitch < lowest) pitch += 12
      while (pitch > highest) pitch -= 12
      const local = step % count
      const length = (end - start) / per
      const tones = steps.get(step) ?? new Map<number, Tone>()
      const same = tones.get(pitch)
      tones.set(pitch, {
        length: Math.min(count - local, Math.max(length, same?.length ?? 0)),
        velocity: Math.max(note.velocity, same?.velocity ?? 0),
        cut: local + length > count || !!same?.cut,
        octave: pitch !== note.pitch || !!same?.octave,
      })
      steps.set(step, tones)
    }
    // Velocities are measured against the part's loudest note. The instrument's volume keeps the synths balanced.
    let loudest = 1
    for (const tones of steps.values()) for (const tone of tones.values()) loudest = Math.max(loudest, tone.velocity)
    const notes = Array.from({ length: bars }, () => [] as (Note & { velocity: number })[])
    for (const [step, tones] of [...steps].sort((a, b) => a[0] - b[0])) {
      const chosen = [...tones].sort((a, b) => b[1].velocity - a[1].velocity || b[0] - a[0]).slice(0, chordLimit)
      counts.dropped += tones.size - chosen.length
      counts.cut += chosen.filter(([, tone]) => tone.cut).length
      counts.octave += chosen.filter(([, tone]) => tone.octave).length
      const lengths = new Set(chosen.map(([, tone]) => tone.length))
      const levels = new Set(chosen.map(([, tone]) => tone.velocity))
      if (lengths.size > 1 || levels.size > 1) counts.merged++
      notes[Math.floor(step / count)].push({
        step: step % count,
        length: Math.max(...lengths),
        pitches: chosen.map(([pitch]) => noteName(pitch)),
        velocity: Math.max(...levels) / loudest,
      })
    }
    const written = notes.map(list => {
      list.forEach((note, i) => {
        if (list[i + 1] && note.step + note.length > list[i + 1].step) counts.shortened++
      })
      const tokens = tokensFor(list, count)
      const values = Array<number>(count).fill(1)
      // A very soft note keeps a little level, because 0 would silence it.
      for (const note of list) values[note.step] = Math.max(0.01, Math.round(note.velocity * 100) / 100)
      return { tokens, values }
    })
    const soft = written.some(bar => bar.values.some(value => value !== 1))

    const base = cleanName(part.label, part.channel === drums ? 'Drums' : kind.name)
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 60)} ${n}`
    used.add(name)
    texts.push(trackText(kind, {
      name, orbit: index + 1, indent: '  ', eol: '\n',
      notes: '<' + written.map(bar => `[${bar.tokens.join(' ')}]`).join(' ') + '>',
      velocity: soft ? velocityCall(written) : '',
    }))
    return { name, instrument: kind.name, notes: part.notes.length, steps: count }
  })

  const moved = counts.moved
  if (moved) changes.push(`${plural(moved, 'note')} moved to the nearest step.`)
  if (counts.cut) changes.push(`${plural(counts.cut, 'note')} cut at the end of a bar. A held note cannot cross a bar line.`)
  if (counts.shortened) changes.push(`${plural(counts.shortened, 'note')} shortened where the next note starts.`)
  if (counts.dropped) changes.push(`${plural(counts.dropped, 'chord tone')} left out. A step holds up to ${chordLimit} notes.`)
  if (counts.merged) changes.push(`Mixed lengths or velocities inside ${plural(counts.merged, 'chord')} became one per chord.`)
  if (counts.octave) changes.push(`${plural(counts.octave, 'note')} outside C1–B7 moved by octaves.`)
  const ignored = midi.tracks.reduce((sum, track) => sum + track.ignored, 0)
  if (ignored) changes.push(`${plural(ignored, 'pitch bend, controller or other message', 'pitch bends, controllers and other messages')} left out.`)
  if (parts.some(part => part.channel === drums)) changes.push('Drums on channel 10 play on the Pulse Drum synth. The Browser has sampled drums to swap in.')

  const name = cleanName(title, 'Untitled').slice(0, 80)
  const source = `// ${name}\nsetcpm(${cpm})\n\nstack(\n  ${texts.join(',\n\n  ')}\n)\n`
  const project = score(source)
  if (project.length !== bars || project.tracks.some(track => !track.grid)) {
    throw new Error('Crust could not arrange this MIDI file as step-grid tracks.')
  }

  // Count the notes that play as written, by comparing the file with the events Strudel produces.
  const bar = midi.division * 4
  const playing = new Map<string, number>()
  project.tracks.forEach((track, i) => {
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
  return { title: name, source, project, bpm, bars, tracks, changes, total, exact }
}
