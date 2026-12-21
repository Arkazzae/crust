import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2

test('a sound change rewrites only the quoted name and undoes exactly', () => {
  const session = createSession(source)
  const id = session.project.tracks[keys].id
  session.setSound(keys, 'square')
  assert.equal(session.project.source, source.replace('.s("triangle")', '.s("square")'))
  assert.equal(session.project.tracks[keys].synth, 'square')
  assert.equal(session.project.tracks[keys].id, id)
  session.undo()
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
})

test('a sound change refuses names Studio cannot play and skips no change', () => {
  const session = createSession(source)
  // A REPL soundfont: Crust cannot play it, and it is no name for an own sample.
  assert.throws(() => session.setSound(keys, 'gm_epiano1'), RangeError)
  session.setSound(keys, 'triangle')
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
})

test('a sound written with an escape or single quotes is replaced inside its quotes', () => {
  const written = source.replace('.s("triangle")', '.s("tri\\x61ngle")').replace('.s("square")', ".s('square')")
  const session = createSession(written)
  session.setSound(keys, 'sine')
  session.setSound(4, 'triangle')
  assert.equal(session.project.source,
    written.replace('.s("tri\\x61ngle")', '.s("sine")').replace(".s('square')", ".s('triangle')"))
})
