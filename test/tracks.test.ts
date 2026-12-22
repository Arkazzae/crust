import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const rest = '[' + Array(16).fill('~').join(' ') + ']'
const empty = '<' + Array(8).fill(rest).join(' ') + '>'
const ids = (session: ReturnType<typeof createSession>) => session.project.tracks.map(t => t.id)

test('a new track comes last with a unique name, a free orbit and empty bars', () => {
  const session = createSession(source)
  const before = ids(session)
  session.addTrack('keys')
  const added = '\n  // Glass Keys 2\n  note("' + empty + '").s("triangle")'
    + '\n    .attack(0.003).decay(0.14).sustain(0.56).release(0.27)\n    .gain(0.54).pan(0.5).orbit(5)'
  assert.equal(session.project.source, source.replace(/\.postgain\(0\.77\)\n\)\n$/, '.postgain(0.77),\n' + added + '\n)\n'))
  assert.deepEqual(ids(session).slice(0, 5), before)
  assert.equal(session.selected, 5)
  assert.equal(session.project.tracks[5].name, 'Glass Keys 2')
  assert.equal(session.project.tracks[5].grid?.length, 8)
  const fresh = session.project.tracks[5].id

  session.undo()
  assert.equal(session.project.source, source)
  assert.deepEqual(ids(session), before)
  session.redo()
  assert.equal(session.project.tracks[5].id, fresh)
  assert.equal(session.project.tracks[5].controls.orbit?.value, 5)
})

test('a project holds eight tracks', () => {
  const session = createSession(source)
  session.addTrack('lead')
  session.addTrack('lead')
  session.addTrack('lead')
  assert.deepEqual(session.project.tracks.slice(5).map(t => t.name), ['Mono Lead', 'Mono Lead 2', 'Mono Lead 3'])
  assert.deepEqual(session.project.tracks.map(t => t.controls.orbit?.value), [0, 1, 2, 3, 4, 5, 6, 7])
  const full = session.project.source
  assert.throws(() => session.addTrack('lead'), RangeError)
  assert.equal(session.project.source, full)
  assert.throws(() => session.addTrack('piano'), RangeError)
})

test('a single track becomes the first of a stack, and orbit 1 counts as taken without .orbit()', () => {
  const single = 'setcpm(30)\nnote("c4 e4").s("sine")\n  .gain(0.5)\n'
  const session = createSession(single)
  session.addTrack('bass')
  assert.equal(session.project.source, 'setcpm(30)\nstack(\n  note("c4 e4").s("sine")\n  .gain(0.5),\n\n  // Sub Bass\n  note("'
    + empty + '").s("sine")\n    .attack(0.009).decay(0.12).sustain(0.8).release(0.2)\n    .gain(0.77).pan(0.5).orbit(0)\n)\n')
  assert.deepEqual(session.project.tracks.map(t => t.name), ['Track 1', 'Sub Bass'])
  session.undo()
  assert.equal(session.project.source, single)
})

test('adding keeps a trailing comma and the line endings of the file', () => {
  const trailing = 'stack(\r\n  // Hum\r\n  note("c4").s("sine").orbit(0),\r\n)\r\n'
  const session = createSession(trailing)
  session.addTrack('pad')
  const text = session.project.source
  assert.ok(text.startsWith('stack(\r\n  // Hum\r\n  note("c4").s("sine").orbit(0),\r\n\r\n  // Cloud Pad\r\n  note("'))
  assert.ok(text.endsWith('.gain(0.21).pan(0.5).orbit(1),\r\n)\r\n'))
  assert.ok(!/[^\r]\n/.test(text))
})

test('removing a track takes its name comment and separator, and undo restores it', () => {
  const cases: [number, RegExp, number][] = [
    [0, /  \/\/ Pulse Drum[\s\S]*?postgain\(0\.91\),\n\n/, 0],
    [2, /,\n\n  \/\/ Glass Keys[\s\S]*?postgain\(0\.83\)/, 2],
    [4, /,\n\n  \/\/ Soft Pluck[\s\S]*?postgain\(0\.77\)/, 3],
  ]
  for (const [index, cut, selected] of cases) {
    const session = createSession(source)
    const before = ids(session)
    session.removeTrack(index)
    assert.equal(session.project.source, source.replace(cut, ''), `remove ${index}`)
    assert.deepEqual(ids(session), before.filter((_, i) => i !== index))
    assert.equal(session.selected, selected)
    session.undo()
    assert.equal(session.project.source, source)
    assert.deepEqual(ids(session), before)
    session.redo()
    assert.equal(session.project.source, source.replace(cut, ''))
  }
})

test('removing keeps the right twin, skips commas in comments and keeps one track', () => {
  const twins = 'stack(\n  note("c4").s("sine") /* a, b */,\n  note("c4").s("sine")\n)\n'
  const session = createSession(twins)
  const second = session.project.tracks[1].id
  session.removeTrack(0)
  assert.equal(session.project.source, 'stack(\n  note("c4").s("sine")\n)\n')
  assert.deepEqual(ids(session), [second])
  assert.equal(session.project.tracks[0].name, 'Track 1')
  assert.throws(() => session.removeTrack(0), RangeError)

  const inline = createSession('stack(note("c4").s("sine"), note("e4").s("sine"))')
  inline.removeTrack(0)
  assert.equal(inline.project.source, 'stack(note("e4").s("sine"))')
  assert.throws(() => createSession('note("c4").s("sine")').removeTrack(0), RangeError)
})

const names = (session: ReturnType<typeof createSession>) => session.project.tracks.map(t => t.name)
const texts = (session: ReturnType<typeof createSession>) => session.project.tracks.map(t => session.project.source.slice(t.start, t.end))
function placed<T>(items: T[], from: number, to: number) {
  const next = items.filter((_, i) => i !== from)
  next.splice(to, 0, items[from])
  return next
}

test('a track moves to every place with its name, text, bus and ID, and back to the same bytes', () => {
  const sources = {
    demo: source,
    windows: 'stack(\r\n  // Low\r\n  note("c2").s("sine"),\r\n\r\n  // Mid\r\n  note("c4").s("sine"),\r\n\r\n  // High\r\n  note("c6").s("sine"),\r\n)\r\n',
    tight: 'stack(note("c4").s("sine").orbit(3),note("e4").s("triangle"),note("g4").s("sine"))',
    notes: 'stack( // the band\n  // Low\n  note("c2").s("sine"), // stays low\n\n  // Two lines\n  // Mid\n  note("c4").s("sine"),\n  /* c, d */\n'
      + '  // High\n  note("c6").s("sine") // the end\n)\n',
  }
  for (const [kind, text] of Object.entries(sources)) {
    const count = createSession(text).project.tracks.length
    for (let from = 0; from < count; from++) for (let to = 0; to < count; to++) {
      const session = createSession(text)
      const before = { ids: ids(session), names: names(session), texts: texts(session) }
      const orbits = session.project.tracks.map(t => t.controls.orbit?.value)
      session.moveTrack(from, to)
      const at = `${kind} ${from} to ${to}`
      assert.deepEqual(ids(session), placed(before.ids, from, to), at)
      assert.deepEqual(texts(session), placed(before.texts, from, to), at)
      assert.deepEqual(session.project.tracks.map(t => t.controls.orbit?.value), placed(orbits, from, to), at)
      if (kind !== 'tight') assert.deepEqual(names(session), placed(before.names, from, to), at)
      assert.equal(session.project.source.length, text.length, at)
      if (from === to) {
        assert.equal(session.canUndo, false)
        continue
      }
      assert.equal(session.selected, to)
      session.moveTrack(to, from)
      assert.equal(session.project.source, text, at + ' and back')
      session.undo()
      session.undo()
      assert.equal(session.project.source, text, at + ' undone')
      assert.deepEqual(ids(session), before.ids)
      session.redo()
      assert.deepEqual(ids(session), placed(before.ids, from, to))
    }
  }
})

test('a moved track takes its own comments, and a heading stays unless it would name another track', () => {
  const notes = createSession('stack(\n  // Low\n  note("c2").s("sine"), // stays low\n  // Mid\n  note("c4").s("sine")\n)\n')
  notes.moveTrack(0, 1)
  assert.equal(notes.project.source, 'stack(\n  // Mid\n  note("c4").s("sine"),\n  // Low\n  note("c2").s("sine") // stays low\n)\n')

  const heading = createSession('stack(\n  // --- Drums ---\n\n  // Kick\n  note("c2").s("sbd"),\n\n  // Snare\n  note("c3").s("sbd")\n)\n')
  heading.moveTrack(1, 0)
  assert.equal(heading.project.source, 'stack(\n  // --- Drums ---\n\n  // Snare\n  note("c3").s("sbd"),\n\n  // Kick\n  note("c2").s("sbd")\n)\n')

  const plain = createSession('stack(\n  // --- Drums ---\n\n  // Kick\n  note("c2").s("sbd"),\n  note("c3").s("sine")\n)\n')
  plain.moveTrack(1, 0)
  assert.deepEqual(names(plain), ['Track 1', 'Kick'])

  const odd = createSession('stack(\n  note("c2").s("sbd") /* a */,\n  note("c3").s("sine")\n)\n')
  assert.throws(() => odd.moveTrack(0, 1), /could not make this change safely/)
  assert.equal(odd.canUndo, false)
  assert.throws(() => odd.moveTrack(0, 2), RangeError)
})

test('track edits wait for an applied Code draft', () => {
  const session = createSession(source)
  session.setDraft(source + '\n')
  assert.throws(() => session.addTrack('keys'), /Apply or revert/)
  assert.throws(() => session.removeTrack(1), /Apply or revert/)
  assert.throws(() => session.moveTrack(0, 1), /Apply or revert/)
})
