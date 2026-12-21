import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitorMix, score } from '../src/audio/score.ts'
import { midi, noteName } from '../src/project/grid.ts'
import { readProject } from '../src/project/read.ts'
import { createSession, type Session } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2
const groups = (text: string, track: number) => {
  const { literal } = readProject(text).tracks[track]
  return text.slice(literal.start, literal.end).match(/\[[^\]]*\]/g)!
}
const notesIn = (session: Session, track: number, bar: number) =>
  session.project.tracks[track].events.filter(e => Math.floor(e.start) === bar)

test('every demo track exposes eight bars of sixteen source tokens', () => {
  const project = score(source)
  for (const track of project.tracks) {
    assert.equal(track.grid?.length, 8)
    for (const bar of track.grid!) {
      assert.equal(bar.steps.length, 16)
      assert.match(source.slice(bar.start, bar.end), /^\[.*\]$/)
      for (const step of bar.steps) assert.equal(source.slice(step.start, step.end), step.note)
    }
  }
  assert.deepEqual(project.tracks[keys].grid![0].steps.slice(0, 4).map(step => step.note), ['c4', 'e4', 'g4', 'c5'])
  assert.equal(midi('c4'), 60)
  assert.equal(midi('Eb4'), 63)
  assert.equal(noteName(61), 'c#4')
})

test('rules outside the step grid stay playable and read-only', () => {
  const sixteen = Array(16).fill('c4').join(' ')
  const rules = [
    `note("c4 e4 g4").s("sine")`,
    `note("<${Array(8).fill(`[${Array(15).fill('c4').join(' ')}]`).join(' ')}>").s("sine")`,
    `note("<${Array(8).fill(`[${sixteen}]`).join(' ')}>*2").s("sine")`,
    `note("<${Array(8).fill(`[${sixteen}]`).join(' ')}>").s("sine").fast(2)`,
    `note("<${Array(7).fill(`[${sixteen}]`).join(' ')} [[c4 e4] ${Array(15).fill('~').join(' ')}]>").s("sine")`,
  ]
  for (const rule of rules) {
    const project = score(rule)
    assert.equal(project.tracks[0].grid, undefined, rule)
    assert.ok(project.tracks[0].events.length > 0)
  }
  // One bar is a project of its own length.
  const single = score(`note("<[${sixteen}]>").s("sine")`)
  assert.equal(single.length, 1)
  assert.equal(single.tracks[0].grid?.length, 1)
  const upper = score(`note("<${Array(8).fill(`[C4 ${Array(15).fill('~').join(' ')}]`).join(' ')}>").s("sine")`)
  assert.equal(upper.tracks[0].grid![0].steps[0].note, 'c4')
})

test('changing one step in bar four leaves the other seven bars and all formatting intact', () => {
  // Uneven spacing and comments around the calls must survive the edit.
  const text = source
    .replace('[c4 d4 a4 d5', '[c4   d4 a4 d5')
    .replace('.s("triangle")', '.s("triangle") /* keys */')
  const session = createSession(text)
  const before = session.project
  const bar = 3
  const notes = [...session.notesAt(keys, bar)]
  assert.equal(notes[2], 'g4')
  notes[2] = 'a4'
  session.setNotes(keys, bar, notes)
  const after = session.project.source
  assert.equal(after, text.slice(0, before.tracks[keys].grid![bar].steps[2].start) + 'a4'
    + text.slice(before.tracks[keys].grid![bar].steps[2].end))
  const old = groups(text, keys)
  const now = groups(after, keys)
  old.forEach((group, i) => i === bar ? assert.notEqual(now[i], group) : assert.equal(now[i], group))
  assert.ok(after.includes('[c4   d4 a4 d5') && after.includes('/* keys */'))
  // Only bar four sounds different, and other voices keep their compiled patterns.
  for (let b = 0; b < 8; b++) {
    if (b !== bar) assert.deepEqual(notesIn(session, keys, b), before.tracks[keys].events.filter(e => Math.floor(e.start) === b))
  }
  assert.equal(notesIn(session, keys, bar)[2].note, 'a4')
  assert.equal(session.project.tracks[0].pattern, before.tracks[0].pattern)
  assert.deepEqual(session.project.tracks.map(t => t.clips), before.tracks.map(t => t.clips))
  assert.equal(session.bar, bar)
  session.focusBar(0)
  assert.deepEqual(session.undo(), { index: keys, bar, kind: 'notes' })
  assert.equal(session.project.source, text)
  assert.equal(session.bar, bar)
  assert.equal(session.redo()?.bar, bar)
  assert.equal(session.project.source, after)
})

test('moving a bar swaps two groups and their clip IDs, while copying keeps the target ID', () => {
  const session = createSession(source)
  const original = session.project
  const clips = original.tracks[keys].clips
  session.setCue(1.25)
  session.moveBar({ track: keys, bar: 1 }, { track: keys, bar: 4 })
  const old = groups(source, keys)
  const now = groups(session.project.source, keys)
  assert.notEqual(old[1], old[4])
  assert.deepEqual(now, [old[0], old[4], old[2], old[3], old[1], ...old.slice(5)])
  assert.deepEqual(session.project.tracks[keys].clips, [clips[0], clips[4], clips[2], clips[3], clips[1], ...clips.slice(5)])
  assert.equal(session.cue, 1.25)
  assert.equal(session.bar, 4)
  assert.deepEqual(session.undo(), { index: keys, bar: 1, kind: 'notes' })
  assert.deepEqual(session.project.tracks[keys].clips, clips)
  assert.equal(session.project.source, source)
  session.redo()
  session.undo()

  session.moveBar({ track: 4, bar: 2 }, { track: keys, bar: 5 }, true)
  assert.equal(groups(session.project.source, keys)[5], groups(source, 4)[2])
  assert.deepEqual(groups(session.project.source, 4), groups(source, 4))
  assert.deepEqual(session.project.tracks[keys].clips, clips)
  assert.equal(session.selected, keys)
  session.undo()

  // Across tracks, each slot takes the other's clip ID and every ID stays unique.
  session.moveBar({ track: 0, bar: 2 }, { track: 1, bar: 0 })
  assert.notEqual(groups(source, 0)[2], groups(source, 1)[0])
  assert.equal(groups(session.project.source, 0)[2], groups(source, 1)[0])
  assert.equal(groups(session.project.source, 1)[0], groups(source, 0)[2])
  const ids = session.project.tracks.flatMap(t => [t.id, ...t.clips])
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(session.project.tracks[1].clips[0], original.tracks[0].clips[2])
  assert.equal(session.project.tracks[0].clips[2], original.tracks[1].clips[0])
  session.undo()
  assert.equal(session.project.source, source)

  // Pulse Drum bars 1 and 2 are equal, so swapping them changes nothing.
  const redo = session.canRedo
  session.moveBar({ track: 0, bar: 0 }, { track: 0, bar: 1 })
  assert.equal(session.project.source, source)
  assert.equal(session.canRedo, redo)
})

test('a rule outside the grid is never flattened by edits on other tracks', () => {
  const rule = 'note("<c4 [e4 g4]>*2").s("sawtooth").fast(2)'
  const text = source.replace(/note\("<\[~ e4[^"]*"\)\.s\("sawtooth"\)/, rule)
  assert.notEqual(text, source)
  const session = createSession(text)
  const pad = session.project.tracks[3]
  assert.equal(pad.grid, undefined)
  assert.throws(() => session.setNotes(3, 0, Array(16).fill('~')), RangeError)
  assert.throws(() => session.moveBar({ track: keys, bar: 0 }, { track: 3, bar: 0 }), RangeError)
  assert.throws(() => session.beginNotes(3, 0), RangeError)
  assert.equal(session.canUndo, false)
  session.setNotes(keys, 0, Array(16).fill('~'))
  session.moveBar({ track: 4, bar: 2 }, { track: 4, bar: 0 })
  assert.ok(session.project.source.includes(rule))
  assert.equal(session.project.tracks[3].pattern, pad.pattern)
  assert.ok(session.project.tracks[3].events.length > 0)
  assert.equal(notesIn(session, keys, 0).length, 0)
})

test('a tuning gesture auditions without history and commits once', () => {
  const session = createSession(source)
  const project = session.project
  const mix = monitorMix(project)
  const gesture = session.beginNotes(keys, 1)
  const notes = [...gesture.initial]
  for (const note of ['c#4', 'd4', 'd#4', 'e4']) {
    notes[0] = note
    gesture.move(notes)
  }
  assert.equal(session.project, project)
  assert.equal(session.canUndo, false)
  assert.equal(session.notesAt(keys, 1)[0], 'e4')
  assert.equal(session.notesAt(keys, 0)[0], 'c4')
  const heard = mix.pattern(session.audibleTracks).queryArc(1, 1 + 1 / 16).filter(hap => hap.value.orbit === keys)
  assert.equal(heard[0].value.note, 'e4')
  gesture.finish()
  assert.equal(session.project.tracks[keys].grid![1].steps[0].note, 'e4')
  assert.equal(session.audibleTracks, session.project.tracks)
  session.undo()
  assert.equal(session.canUndo, false)
  assert.equal(session.project.source, source)

  const cancelled = session.beginNotes(keys, 1)
  cancelled.move(['e4', ...cancelled.initial.slice(1)])
  cancelled.cancel()
  cancelled.finish()
  assert.equal(session.project.source, source)
  const back = session.beginNotes(keys, 1)
  back.move(['e4', ...back.initial.slice(1)])
  back.move(back.initial)
  back.finish()
  assert.equal(session.canUndo, false)
  assert.equal(session.audibleTracks, session.project.tracks)
  assert.throws(() => session.setNotes(keys, 1, ['c4']), RangeError)
  assert.throws(() => session.setNotes(keys, 8, Array(16).fill('~')), RangeError)
  assert.throws(() => session.setNotes(keys, 1, Array(16).fill('h4')), RangeError)
})
