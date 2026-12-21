import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score } from '../src/audio/score.ts'
import {
  checkNotes, noteAt, notesIn, readGrid, resized, shifted, tokensFor, transposeToken, withNote, withoutNote,
} from '../src/project/grid.ts'
import { readProject } from '../src/project/read.ts'
import { createSession } from '../src/session/session.ts'

const empty = (count = 16) => Array(count).fill('~').join(' ')
const project = (bar: string, count = 16) =>
  `note("<[${bar}] ${Array(7).fill(`[${empty(count)}]`).join(' ')}>").s("triangle")`
const grid = (text: string) => {
  const [track] = readProject(text).tracks
  return readGrid(track, 8)
}

test('holds, chords and thirty-second bars are part of the step grid', () => {
  const bar = 'c4 _ _ [e4, G4,c5] _ ~ d4 ~ ~ ~ ~ ~ ~ ~ ~ ~'
  const text = project(bar)
  const steps = grid(text)![0].steps
  assert.deepEqual(steps.slice(0, 7).map(step => step.note), ['c4', '_', '_', '[e4,g4,c5]', '_', '~', 'd4'])
  // Each step points at its own source token, a chord with its spaces included.
  assert.equal(text.slice(steps[3].start, steps[3].end), '[e4, G4,c5]')
  const events = score(text).tracks[0].events.filter(event => event.start < 1)
  assert.deepEqual(events.map(event => [event.note, event.start * 16, event.duration * 16]),
    [['c4', 0, 3], ['e4', 3, 2], ['g4', 3, 2], ['c5', 3, 2], ['d4', 6, 1]])

  const fine = `note("<${Array(8).fill(`[c4 _ ${empty(30)}]`).join(' ')}>").s("triangle")`
  assert.equal(grid(fine)![0].steps.length, 32)
})

test('patterns Studio cannot edit as steps stay read-only rules', () => {
  const rules = [
    project('_ c4 ' + empty(14)),
    project('~ _ ' + empty(14)),
    project('[c4,e4,g4,b4,d5] ' + empty(15)),
    project('[c4,c4] ' + empty(15)),
    project('[c4 e4] ' + empty(15)),
    project('[c4] ' + empty(15)),
    `note("<[${empty(32)}] ${Array(7).fill(`[${empty(16)}]`).join(' ')}>").s("triangle")`,
    project(empty(24), 24),
  ]
  for (const rule of rules) {
    let track
    try {
      track = score(rule).tracks[0]
    } catch {
      continue
    }
    assert.equal(track.grid, undefined, rule)
  }
  assert.throws(() => readProject('note("[_ c4]").s("sine")'), /hold/)
})

test('notes, lengths and chords convert to tokens and back', () => {
  const tokens = ['c4', '_', '~', '[e4,g4]', '_', '_', '~', '~']
  const notes = notesIn(tokens)
  assert.deepEqual(notes, [
    { step: 0, length: 2, pitches: ['c4'] },
    { step: 3, length: 3, pitches: ['e4', 'g4'] },
  ])
  assert.deepEqual(tokensFor(notes, 8), tokens)
  assert.equal(noteAt(tokens, 5)?.step, 3)
  assert.equal(noteAt(tokens, 2), undefined)
  // A longer note stops where the next one starts.
  assert.deepEqual(tokensFor([{ step: 0, length: 6, pitches: ['c4'] }, { step: 2, length: 1, pitches: ['d4'] }], 4),
    ['c4', '_', 'd4', '~'])
  assert.equal(transposeToken('[e4,g4]', 2), '[f#4,a4]')
  assert.equal(transposeToken('_', 2), '_')
  assert.throws(() => transposeToken('b7', 1), /between C1 and B7/)
  assert.deepEqual(shifted(['a7', 'b7'], 3), ['a7', 'b7'])
  assert.throws(() => checkNotes(['_', '~'], 2), /hold/)
  assert.throws(() => checkNotes(['[c4,d4,e4,f4,g4]', '~'], 2), /up to 4/)
  assert.throws(() => checkNotes(['c4'], 2), /2 steps/)

  assert.deepEqual(resized(tokens, notes[0], 1), ['c4', '_', '_', '[e4,g4]', '_', '_', '~', '~'])
  assert.equal(resized(tokens, notes[0], 2)?.[3], '[e4,g4]')
  assert.equal(resized(tokens, { ...notes[0], length: 1 }, -1), undefined)
  assert.deepEqual(withoutNote(tokens, 3), ['c4', '_', '~', '~', '~', '~', '~', '~'])
  assert.deepEqual(withNote(tokens, { step: 2, length: 3, pitches: ['b3'] }), ['c4', '_', 'b3', '[e4,g4]', '_', '_', '~', '~'])
})

test('bar tools move whole notes and keep chords together', () => {
  const bar = '[c4,e4] _ ~ g4 ' + empty(12)
  const session = createSession(project(bar))
  const before = session.project.source
  session.setNotes(0, 0, ['[c4,e4]', '_', '_', 'g4', ...Array(12).fill('~')])
  // Only the changed token is rewritten.
  assert.equal(session.project.source, before.replace('[c4,e4] _ ~ g4', '[c4,e4] _ _ g4'))
  session.undo()
  assert.equal(session.project.source, before)
  assert.throws(() => session.setNotes(0, 0, ['_', ...Array(15).fill('~')]), /hold/)
  assert.equal(session.project.source, before)
})

test('the project length comes from the tracks and changes every step-grid track at once', () => {
  const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')
  const session = createSession(demo)
  const before = session.project
  assert.equal(before.length, 8)
  session.focusBar(7)
  session.setCue(7.5)
  session.setLength(12)
  const longer = session.project
  assert.equal(longer.length, 12)
  for (const [i, track] of longer.tracks.entries()) {
    assert.equal(track.grid?.length, 12)
    assert.deepEqual(track.clips.slice(0, 8), before.tracks[i].clips)
    assert.equal(new Set(track.clips).size, 12)
    assert.ok(track.grid!.slice(8).every(bar => bar.steps.every(step => step.note === '~')))
  }
  // Only empty bars were added at the end of each pattern.
  assert.equal(longer.source.replaceAll((' [' + empty() + ']').repeat(4) + '>"', '>"'), demo)

  session.setLength(4)
  assert.equal(session.project.length, 4)
  assert.equal(session.bar, 3)
  assert.equal(session.cue, 0)
  assert.deepEqual(session.project.tracks.map(track => track.clips), before.tracks.map(track => track.clips.slice(0, 4)))
  session.undo()
  assert.equal(session.project.source, longer.source)
  session.undo()
  assert.equal(session.project.source, demo)
  assert.deepEqual(session.project.tracks.map(track => track.clips), before.tracks.map(track => track.clips))
  assert.throws(() => session.setLength(33), /1 to 32/)
  assert.throws(() => session.setLength(0), /1 to 32/)

  // Most tracks set the length. A track with another number of bars plays as a rule.
  const bars = (count: number) => `note("<${Array(count).fill(`[${empty()}]`).join(' ')}>").s("sine")`
  const mixed = score(`stack(${bars(2)}, ${bars(3)}, ${bars(2)})`)
  assert.equal(mixed.length, 2)
  assert.deepEqual(mixed.tracks.map(track => track.grid?.length), [2, undefined, 2])
  assert.equal(score(`stack(${bars(2)}, ${bars(3)})`).length, 3)
  assert.equal(score(`note("c4 e4").s("sine")`).length, 8)
})

test('a track moves between grids of 16 and 32 steps without changing its timing', () => {
  const bar = 'c4 _ [e4,g4] ~ d4 ' + empty(11)
  const session = createSession(project(bar))
  const before = session.project
  const events = (value = session.project) => value.tracks[0].events.map(event => [event.note, event.start, event.duration])
  session.setResolution(0, 32)
  assert.equal(session.project.tracks[0].grid![0].steps.length, 32)
  assert.deepEqual(session.notesAt(0, 0).slice(0, 10), ['c4', '_', '_', '_', '[e4,g4]', '_', '~', '~', 'd4', '_'])
  assert.deepEqual(events(), events(before))
  session.setResolution(0, 16)
  assert.equal(session.project.source, project(bar.replace('[e4,g4]', '[e4,g4]')).replace(/  +/g, ' '))
  session.setResolution(0, 32)
  const fine = [...session.notesAt(0, 0)]
  fine[3] = '~'
  session.setNotes(0, 0, fine)
  assert.throws(() => session.setResolution(0, 16), /bar 1 start or end between sixteenth steps/)
  assert.throws(() => session.setResolution(0, 24), /16 or 32/)

  // A bar copied from a 16-step track keeps its timing on a 32-step track.
  const two = createSession(`stack(${project(bar)}, ${project(empty())})`)
  two.setResolution(1, 32)
  two.moveBar({ track: 0, bar: 0 }, { track: 1, bar: 0 }, true)
  assert.deepEqual(two.project.tracks[1].events.filter(event => event.start < 1).map(event => [event.note, event.start, event.duration]),
    two.project.tracks[0].events.filter(event => event.start < 1).map(event => [event.note, event.start, event.duration]))
})
