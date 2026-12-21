import test from 'node:test'
import assert from 'node:assert/strict'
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
