import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score } from '../src/audio/score.ts'
import { encodeMidi, type MidiTrack } from '../src/export/midi.ts'
import { midiTracks } from '../src/export/notes.ts'
import { arrangeMidi } from '../src/import/arrange.ts'
import { parseMidi } from '../src/import/midi.ts'
import { limits } from '../src/project/read.ts'

const demo = score(readFileSync('src/project/glass-prelude.strudel', 'utf8'))

// Hand-built files, for what Crust's own writer never produces.
const word = (value: number, size: number) => Array.from({ length: size }, (_, i) => (value >> (8 * (size - 1 - i))) & 0xff)
const chunk = (type: string, body: number[]) => [...type].map(c => c.charCodeAt(0)).concat(word(body.length, 4), body)
const smf = (format: number, division: number, ...tracks: number[][]) =>
  new Uint8Array([...chunk('MThd', [...word(format, 2), ...word(tracks.length, 2), ...word(division, 2)]), ...tracks.flatMap(body => chunk('MTrk', body))])
const tempo = (bpm: number) => [0xff, 0x51, 3, ...word(Math.round(60_000_000 / bpm), 3)]
const end = [0, 0xff, 0x2f, 0]
const notes = (list: [number, number, number, number?][]) =>
  list.map(([start, duration, pitch, velocity = 100]) => ({ start, duration, pitch, velocity }))
const arrange = (tracks: MidiTrack[], bpm = 120) => arrangeMidi(parseMidi(encodeMidi('Test', bpm, tracks)), 'Test')

test('Crust tracks come back from their own MIDI file with every note in place', () => {
  const bytes = encodeMidi(demo.title, demo.bpm, midiTracks(demo, demo.length))
  const midi = parseMidi(bytes)
  assert.equal(midi.format, 1)
  assert.equal(midi.division, 480)
  assert.deepEqual(midi.tracks.map(track => track.name), ['Glass Prelude', ...demo.tracks.map(track => track.name)])
  const plan = arrangeMidi(midi, 'Glass Prelude')
  assert.equal(plan.exact, plan.total)
  assert.deepEqual(plan.changes, ['Drums on channel 10 play on the Pulse Drum synth. The Browser has sampled drums to swap in.'])
  assert.match(plan.source, /^\/\/ Glass Prelude\nsetcpm\(26\)\n\nstack\(\n {2}\/\/ Pulse Drum\n/)
  assert.equal(plan.bars, demo.length)
  // Names suggest the instrument when the file has no program changes.
  assert.deepEqual(plan.project.tracks.map(track => track.synth), demo.tracks.map(track => track.synth))
  const timing = (events: typeof demo.tracks[0]['events']) => events.map(event => [event.note, event.start, event.duration])
  plan.project.tracks.forEach((track, i) => assert.deepEqual(timing(track.events), timing(demo.tracks[i].events)))
})

test('running status, silent note-ons, system messages and format 0 channels', () => {
  const body = [
    0, ...tempo(120), 0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0xff, 0x03, 4, ...[...'Duo\x07'].map(c => c.charCodeAt(0)),
    0, 0xc1, 33,
    0, 0x90, 60, 100, 0, 64, 90,
    0, 0x91, 36, 110,
    0, 0xf0, 3, 1, 2, 0xf7,
    0, 0xe0, 0, 0x40,
    0x83, 0x60, 0x90, 60, 0, 0, 64, 0,
    0, 0x81, 36, 0,
    0, 0x90, 67, 80,
  ]
  const midi = parseMidi(smf(0, 480, [...body, ...end]))
  const [track] = midi.tracks
  assert.equal(track.name, 'Duo')
  assert.deepEqual(midi.tempos, [{ tick: 0, bpm: 120 }])
  assert.deepEqual(midi.meters, [{ tick: 0, numerator: 3, denominator: 4 }])
  assert.deepEqual(track.notes.map(note => [note.pitch, note.channel, note.tick, note.duration, note.velocity]),
    [[36, 1, 0, 480, 110], [60, 0, 0, 480, 100], [64, 0, 0, 480, 90], [67, 0, 480, 0, 80]])
  assert.equal(track.ignored, 2)
  assert.equal(track.programs.get(1), 33)

  const plan = arrangeMidi(midi, 'Duo\nfile')
  assert.equal(plan.title, 'Duo file')
  assert.deepEqual(plan.tracks.map(item => [item.name, item.instrument]), [['Glass Keys', 'Glass Keys'], ['Sub Bass', 'Sub Bass']])
  assert.equal(plan.bpm, 120)
  assert.ok(plan.changes.includes('Counted in 4/4 bars. The file uses 3/4.'))
  assert.ok(plan.changes.includes('2 pitch bends, controllers and other messages left out.'))
  // The note without a note-off ends with its track and still plays one step.
  assert.ok(plan.changes.includes('1 note moved to the nearest step.'))
  // A note of no length lasts a thirty-second, so the part takes 32 steps.
  assert.match(plan.source, /note\("<\[\[c4,e4\] _ _ _ _ _ _ _ g4 ~/)
})

test('files Crust cannot read are refused with a reason', () => {
  const cases: [Uint8Array, RegExp][] = [
    [new TextEncoder().encode('not a midi file'), /Standard MIDI File/],
    [smf(2, 480, end), /format 2/],
    [smf(1, 0xe728, end), /SMPTE/],
    [smf(1, 480, end).slice(0, 25), /cut short|ends in the middle/],
    [smf(1, 480, [0xff, 0xff, 0xff, 0xff, 0x7f, 0x90, 60, 100, ...end]), /longer than four bytes/],
    [smf(1, 480, [0, 60, 100, ...end]), /data byte where an event should start/],
    [smf(1, 480, [0, 0x90, 160, 100, ...end]), /above 127/],
    [new Uint8Array(1_000_001), /up to 1 MB/],
  ]
  for (const [bytes, message] of cases) assert.throws(() => parseMidi(bytes), message)
  assert.throws(() => arrangeMidi(parseMidi(smf(1, 480, [0, ...tempo(90), ...end])), 'x'), /no notes/)
})

test('the grid keeps chords, holds and velocity, and says what it had to change', () => {
  const plan = arrange([
    { name: 'Lead\u0007 Line', channel: 0, notes: notes([
      [0, 1, 60], [0, 1, 64], [0, 1, 67], [0, 0.5, 71], [0, 1, 74],
      [1, 0.25, 62, 50], [2, 2, 65], [3, 2, 67],
      [5, 0.25, 12],
    ]) },
    { name: 'Lead Line', channel: 1, notes: notes([[0.125, 0.125, 72], [0.5, 0.375, 72]]) },
  ])
  assert.deepEqual(plan.tracks.map(track => [track.name, track.instrument, track.steps]),
    [['Lead Line', 'Mono Lead', 16], ['Lead Line 2', 'Mono Lead', 32]])
  // The four loudest tones stay, the highest first on a tie. One velocity and one length per chord.
  const [first, second] = plan.project.tracks
  assert.deepEqual(first.grid![0].steps.map(step => step.note).slice(0, 13),
    ['[e4,g4,b4,d5]', '_', '_', '_', 'd4', '~', '~', '~', 'f4', '_', '_', '_', 'g4'])
  assert.equal(first.grid![1].steps[4].note, 'c1')
  // Velocity is measured against the loudest note of the part.
  assert.deepEqual(first.events.slice(0, 5).map(event => event.velocity), [1, 1, 1, 1, 0.5])
  assert.equal(second.grid![0].steps.length, 32)
  assert.deepEqual(second.grid![0].steps.slice(0, 8).map(step => step.note), ['~', 'c5', '~', '~', 'c5', '_', '_', '~'])
  assert.deepEqual(plan.changes, [
    '1 note cut at the end of a bar. A held note cannot cross a bar line.',
    '1 note shortened where the next note starts.',
    '1 chord tone left out. A step holds up to 4 notes.',
    'Mixed lengths or velocities inside 1 chord became one per chord.',
    '1 note outside C1–B7 moved by octaves.',
  ])
  // The dropped c4, the shorter b4, the shortened f4, the cut g4 and the moved c0 differ from the file.
  assert.deepEqual([plan.exact, plan.total], [6, 11])
})

test('more than eight parts or 32 bars, and tempos Crust cannot play, are reported', () => {
  const parts: MidiTrack[] = Array.from({ length: 10 }, (_, i) => ({
    name: `Part ${i + 1}`, channel: i < 9 ? i : 10, notes: notes(Array.from({ length: i + 1 }, (_, n) => [n, 1, 60] as [number, number, number])),
  }))
  parts[9].notes.push(...notes([[40 * 4, 1, 60]]))
  const plan = arrange(parts)
  assert.deepEqual(plan.tracks.map(track => track.name).slice(0, 2), ['Part 3', 'Part 4'])
  assert.equal(plan.tracks.length, 8)
  assert.equal(plan.bars, 32)
  assert.ok(plan.changes.includes('Kept the 8 parts with the most notes. 2 parts with 3 notes left out.'))
  assert.ok(plan.changes.includes('Kept the first 32 bars. 1 later note left out.'))

  const fast = smf(1, 96, [0, ...tempo(250), 0x83, 0x00, ...tempo(90), 0, 0x90, 60, 100, 96, 0x80, 60, 0, ...end])
  const quick = arrangeMidi(parseMidi(fast), 'Fast')
  assert.equal(quick.bpm, 200)
  assert.deepEqual(quick.changes, [
    'Plays at 200 BPM throughout. The file changes tempo 1 time.',
    'The tempo of 250 BPM became 200 BPM, the fastest Crust plays.',
  ])
  assert.match(quick.source, /setcpm\(50\)/)
})

test('a long file arranges without running out of stack', () => {
  // Unclosed repeats of one pitch must not slow the reader down.
  const held = smf(1, 96, [...Array.from({ length: 50_000 }, () => [0, 0x90, 60, 100]).flat(), ...end])
  assert.equal(parseMidi(held).tracks[0].notes.length, 50_000)
  // The reader allows 200,000 notes, more than a spread into Math.max can take.
  const count = 200_000
  const plan = arrangeMidi({
    format: 1, division: 96, tempos: [], meters: [],
    tracks: [{
      name: 'Long', programs: new Map(), ignored: 0,
      notes: Array.from({ length: count }, (_, i) => ({ tick: i * 12, duration: 12, pitch: 48 + (i % 24), velocity: 1 + (i % 127), channel: 0 })),
    }],
  }, 'Long')
  assert.equal(plan.bars, 32)
  assert.equal(plan.total, count)
  assert.ok(plan.changes.includes(`Kept the first 32 bars. ${count - 32 * 32} later notes left out.`))
})

test('a file that fills every limit still opens', () => {
  // Eight tracks of 32 bars, a four-note chord on every thirty-second step, each a little softer than the last.
  const chord = [61, 63, 66, 68]
  const tracks: MidiTrack[] = Array.from({ length: 8 }, (_, t) => ({
    name: `Dense ${t + 1}`, channel: t, notes: Array.from({ length: 32 * 32 }, (_, step) => chord.map(pitch => ({
      start: step / 8, duration: 1 / 8, pitch, velocity: 127 - (step % 64),
    }))).flat(),
  }))
  const plan = arrange(tracks)
  assert.equal(plan.bars, 32)
  assert.equal(plan.exact, plan.total)
  assert.ok(plan.source.length <= limits.source)
  for (const track of plan.project.tracks) {
    assert.equal(track.events.length, limits.events)
    assert.equal(track.grid![0].steps.length, 32)
    assert.ok(track.notes.length <= limits.notes && track.velocity!.text.length <= limits.velocity)
  }
})
