import test from 'node:test'
import assert from 'node:assert/strict'
import { score } from '../src/audio/score.ts'
import { midiTracks } from '../src/export/notes.ts'
import { moveNotes, readGrid, velocitiesOf, velocityCall } from '../src/project/grid.ts'
import { readProject } from '../src/project/read.ts'
import { createSession } from '../src/session/session.ts'

const rests = (count: number) => Array(count).fill('~').join(' ')
const bars = (first: string, count = 16, length = 2) => `<[${first}] ${Array(length - 1).fill(`[${rests(count)}]`).join(' ')}>`
const lead = 'c4 _ e4 ~ g4 ~ ~ ~ ' + rests(8)
const track = (notes: string, velocity?: string, rest = '.s("sine")') =>
  `note("${notes}")${velocity === undefined ? '' : `.velocity("${velocity}")`}${rest}`
const events = (text: string) => score(text).tracks[0].events.map(event => `${event.note}@${event.velocity}`)

test('velocity is read right after note() and limited to numbers, rests and groups', () => {
  const text = track(bars(lead), bars('0.5 ~ .25 ~ 1.0 ' + rests(11)))
  const [voice] = readProject(text).tracks
  assert.equal(text.slice(voice.velocity!.literal.start, voice.velocity!.literal.end), `"${bars('0.5 ~ .25 ~ 1.0 ' + rests(11))}"`)
  assert.equal(text.slice(voice.velocity!.call.start, voice.velocity!.call.end), `.velocity("${bars('0.5 ~ .25 ~ 1.0 ' + rests(11))}")`)
  assert.equal(text.slice(0, voice.head), `note("${bars(lead)}")`)
  assert.deepEqual(events(text), ['c4@0.5', 'e4@0.25', 'g4@1'])

  const refused: [string, RegExp][] = [
    [`note("c4").s("sine").velocity("1")`, /right after note/],
    [`note("c4").velocity(0.5).s("sine")`, /quoted velocity pattern/],
    [`note("c4").velocity("1").velocity("1").s("sine")`, /right after note/],
    [`note("c4").velocity("[0.5,1]").s("sine")`, /velocities from 0 to 1/],
    [`note("c4").velocity("1.5").s("sine")`, /velocities from 0 to 1/],
    [`note("c4").velocity("1*2").s("sine")`, /velocities from 0 to 1/],
    [`note("c4").velocity("_").s("sine")`, /velocities from 0 to 1/],
    [`note("c4").velocity("[1").s("sine")`, /close all pattern brackets/],
    [`note("c4").velocity("[]").s("sine")`, /brackets and values/],
    [`note("c4").velocity("").s("sine")`, /1 to 8,000 characters/],
    [`note("c4").velocity("${'1 '.repeat(4001)}").s("sine")`, /1 to 8,000 characters/],
    [`note("c4").velocity("\\x31").s("sine")`, /quoted velocity pattern/],
  ]
  for (const [source, message] of refused) assert.throws(() => readProject(source), message, source)
})

test('a note needs a number where it starts, or the track plays as a rule', () => {
  const ok = track(bars(lead), bars('0.5 0.9 0.25 0.3 1 ' + rests(11)))
  const steps = readGrid(readProject(ok).tracks[0], 2)!
  // A number on a hold or a rest is ignored by mini and by Studio.
  assert.deepEqual(velocitiesOf(steps[0]).slice(0, 5), [0.5, 0.9, 0.25, 0.3, 1])
  assert.deepEqual(events(ok), ['c4@0.5', 'e4@0.25', 'g4@1'])

  // A rest where a note starts drops that note, so Studio cannot show the bar as steps.
  const dropped = track(bars(lead), bars('0.5 ~ ~ ~ 1 ' + rests(11)))
  assert.equal(readGrid(readProject(dropped).tracks[0], 2), undefined)
  // The notes still set the project's length, so the rule plays once.
  assert.deepEqual(events(dropped), ['c4@0.5', 'g4@1'])
  assert.equal(score(dropped).length, 2)
  assert.equal(score(dropped).tracks[0].grid, undefined)
  for (const velocity of [bars('1 ' + rests(15), 16, 1), '0.8', bars('1 ~ 1 ~ 1 ' + rests(10)), bars('[1 1] ~ 1 ~ 1 ' + rests(11))]) {
    assert.equal(score(track(bars(lead), velocity)).tracks[0].grid, undefined, velocity)
  }
})

test('a velocity-only edit in Code changes what plays', () => {
  const before = track(bars(lead), bars('0.5 ~ 0.25 ~ 1 ' + rests(11)))
  const session = createSession(before)
  session.setDraft(before.replace('0.25', '0.75'))
  session.applyDraft()
  assert.deepEqual(session.project.tracks[0].events.map(event => event.velocity), [0.5, 0.75, 1])
})

test('velocity edits write the call, keep it in step with the notes and remove it at full velocity', () => {
  const text = `note('${bars(lead)}')\n  .s('sine')`
  const session = createSession(text)
  const values = Array(16).fill(1)
  values.splice(0, 3, 0.5, 0.123, 0.25)
  session.setVelocity(0, 0, values)
  const call = `.velocity('${bars('0.5 ~ 0.25 ~ 1 ' + rests(11))}')`
  assert.equal(session.project.source, `note('${bars(lead)}')${call}\n  .s('sine')`)
  assert.deepEqual(session.velocitiesAt(0, 0).slice(0, 5), [0.5, 1, 0.25, 1, 1])
  // Nothing changes when the notes keep their values. A value on a step without a note is not written.
  session.setVelocity(0, 0, values.map((value, i) => i === 1 ? 0.7 : value))
  assert.ok(session.project.source.includes(call))

  // A note keeps its velocity when it changes. A new note plays at 1 and a removed note leaves a rest.
  session.setNotes(0, 0, ['d4', '_', '~', '~', 'g4', 'a4', ...Array(10).fill('~')])
  assert.ok(session.project.source.includes(`.velocity('${bars('0.5 ~ ~ ~ 1 1 ' + rests(10))}')`))
  // Moving notes takes their velocities along.
  const moved = moveNotes(session.notesAt(0, 0), session.velocitiesAt(0, 0), note => ({ ...note, step: note.step + 1 }))
  session.setNotes(0, 0, moved.tokens, moved.values)
  assert.ok(session.project.source.includes(`.velocity('${bars('~ 0.5 ~ ~ ~ 1 1 ' + rests(9))}')`))

  session.setVelocity(0, 0, Array(16).fill(1))
  assert.equal(session.project.source, `note('${bars('~ d4 _ ~ ~ g4 a4 ' + rests(9))}')\n  .s('sine')`)
  // Undo returns to each revision byte for byte, back to the first.
  for (let i = 0; i < 4; i++) session.undo()
  assert.equal(session.project.source, text)
  assert.throws(() => session.setVelocity(0, 0, Array(16).fill(1.2)), /from 0 to 1/)
  assert.throws(() => session.setVelocity(0, 0, [1]), /from 0 to 1/)

  // A call on its own line leaves with its line.
  const lines = `note("${bars(lead)}")\n  .velocity("${bars('0.5 ~ 1 ~ 1 ' + rests(11))}")\n  .s("sine")`
  const other = createSession(lines)
  other.setVelocity(0, 0, Array(16).fill(1))
  assert.equal(other.project.source, `note("${bars(lead)}")\n  .s("sine")`)
})

test('numbers equal in value stay as typed, with all their digits', () => {
  const text = track(bars(lead), bars('.5 ~ 1.0 ~ 0.333 ' + rests(11)))
  const precise = createSession(track(bars(lead), bars('0.123456 ~ 1 ~ 1 ' + rests(11))))
  precise.setNotes(0, 0, ['c4', '_', 'e4', '~', 'a4', ...Array(11).fill('~')])
  assert.ok(precise.project.source.includes(bars('0.123456 ~ 1 ~ 1 ' + rests(11))))
  const session = createSession(text)
  session.setNotes(0, 0, ['c4', '_', 'e4', '~', 'a4', ...Array(11).fill('~')])
  assert.equal(session.project.source, track(bars('c4 _ e4 ~ a4 ~ ~ ~ ' + rests(8)), bars('.5 ~ 1.0 ~ 0.333 ' + rests(11))))
  // A velocity edit rounds only the value it changes, and a move keeps the digits it carries.
  const values = session.velocitiesAt(0, 0)
  values[0] = 0.6666
  session.setVelocity(0, 0, values)
  assert.ok(session.project.source.includes(bars('0.67 ~ 1.0 ~ 0.333 ' + rests(11))))
  session.moveBar({ track: 0, bar: 0 }, { track: 0, bar: 1 }, true)
  assert.ok(session.project.source.includes(`[0.67 ~ 1 ~ 0.333 ${rests(11)}]>`))
  // Bar 1 still has softer notes, so the call stays when bar 0 is back at 1. Its 1.0 stays as typed.
  session.setVelocity(0, 0, Array(16).fill(1))
  assert.ok(session.project.source.includes(`.velocity("<[1 ~ 1.0 ~ 1 ${rests(11)}] [0.67 ~ 1 ~ 0.333`))
})

test('bars carry velocity between tracks, lengths and grids', () => {
  const soft = track(bars(lead), bars('0.5 ~ 0.25 ~ 1 ' + rests(11)), '.s("sine").orbit(1)')
  const plain = track(bars('a3 ' + rests(15)), undefined, '.s("triangle").orbit(2)')
  const text = `stack(\n  ${soft},\n  ${plain}\n)`
  const session = createSession(text)

  // A copy to a track without the call writes it for every bar of that track.
  session.moveBar({ track: 0, bar: 0 }, { track: 1, bar: 1 }, true)
  assert.ok(session.project.source.includes(`.velocity("<[1 ${rests(15)}] [0.5 ~ 0.25 ~ 1 ${rests(11)}]>").s("triangle")`))
  // A copy from a track without the call writes 1 for its notes.
  session.undo()
  session.moveBar({ track: 1, bar: 0 }, { track: 0, bar: 1 }, true)
  assert.ok(session.project.source.includes(`.velocity("<[0.5 ~ 0.25 ~ 1 ${rests(11)}] [1 ${rests(15)}]>")`))
  // A swap moves both bars' values.
  session.undo()
  session.moveBar({ track: 0, bar: 0 }, { track: 0, bar: 1 })
  assert.ok(session.project.source.includes(`.velocity("<[${rests(16)}] [0.5 ~ 0.25 ~ 1 ${rests(11)}]>")`))
  session.undo()

  session.setLength(3)
  assert.ok(session.project.source.includes(`.velocity("<[0.5 ~ 0.25 ~ 1 ${rests(11)}] [${rests(16)}] [${rests(16)}]>")`))
  session.setResolution(0, 32)
  const fine = session.project.source
  assert.ok(fine.includes(`.velocity("<[0.5 ~ ~ ~ 0.25 ~ ~ ~ 1 ${rests(23)}] [${rests(32)}] [${rests(32)}]>")`))
  assert.deepEqual(session.project.tracks[0].events.map(event => event.velocity), [0.5, 0.25, 1])
  // A bar copied from 32 steps to 16 keeps its notes and velocities in time.
  session.moveBar({ track: 0, bar: 0 }, { track: 1, bar: 2 }, true)
  assert.ok(session.project.source.includes(`.velocity("<[1 ${rests(15)}] [${rests(16)}] [0.5 ~ 0.25 ~ 1 ${rests(11)}]>").s("triangle")`))
  session.undo()
  session.setResolution(0, 16)
  session.setLength(2)
  assert.equal(session.project.source, text)
})

test('MIDI velocity follows gain and velocity, and silent notes stay out', () => {
  const text = track(bars('c4 e4 g4 ' + rests(13)), bars('0.5 0 1 ' + rests(13)), '.s("sine").gain(0.5)')
  const [part] = midiTracks(score(text), 2)
  assert.deepEqual(part.notes.map(item => [item.pitch, item.velocity]), [[60, 32], [67, 64]])
  // A number keeps its digits. A computed one is written with two decimals.
  assert.equal(velocityCall([{ tokens: ['c4', '_', 'e4'], values: [0.456, 1, 0.1 + 0.2] }], "'"), `.velocity('<[0.456 ~ 0.3]>')`)
})
