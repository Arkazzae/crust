import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitorMix } from '../src/audio/score.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2

test('a gesture auditions just one voice, then publishes one precise edit', () => {
  const session = createSession(source)
  const project = session.project
  const mix = monitorMix(project)
  const drag = session.beginControl(keys, 'lpf')
  for (let hz = 3400; hz >= 1200; hz -= 10) drag.move(hz)
  assert.deepEqual(session.dialAt(keys), { control: 'lpf', value: 1200 })
  assert.equal(session.dialAt(0), undefined)
  assert.equal(session.project, project)
  assert.equal(session.canUndo, false)
  assert.equal(session.audibleTracks[0], project.tracks[0])
  assert.equal(session.audibleTracks[keys].events, project.tracks[keys].events)
  assert.equal(project.tracks[keys].pattern.queryArc(0, 1)[0].value.cutoff, 3400)
  const preview = mix.pattern(session.audibleTracks).queryArc(0, 8)
  const changed = preview.filter(hap => hap.value.orbit === keys)
  assert.equal(changed.length, 128)
  assert.ok(changed.every(hap => hap.value.cutoff === 1200))
  drag.finish()
  assert.equal(session.project.source, source.replace('.lpf(3400)', '.lpf(1200)'))
  assert.equal(session.dialAt(keys), undefined)
  assert.equal(session.project.tracks[0].pattern, project.tracks[0].pattern)
  assert.equal(session.project.tracks[keys].events, project.tracks[keys].events)
  assert.equal(session.undo()?.index, keys)
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
  assert.equal(session.redo()?.index, keys)
  assert.equal(session.controlAt(keys, 'lpf'), 1200)
})

test('cancellation, no-op drags and stale input preserve revision and redo', () => {
  const session = createSession(source)
  session.setControl(keys, 'lpf', 1200)
  session.undo()
  const original = session.project
  const first = session.beginControl(keys, 'lpf')
  first.move(450)
  first.cancel()
  first.finish()
  assert.equal(session.audibleTracks, original.tracks)
  const second = session.beginControl(keys, 'lpf')
  second.move(980)
  second.move(3400)
  second.finish()
  assert.equal(session.project, original)
  assert.equal(session.canUndo, false)
  assert.equal(session.canRedo, true)
  const stale = session.beginControl(1, 'lpf')
  stale.move(160)
  session.redo()
  stale.move(170)
  stale.finish()
  assert.equal(session.project.source, source.replace('.lpf(3400)', '.lpf(1200)'))
})

test('edits rebase later ranges and leave equal literals, comments and spacing untouched', () => {
  const text = source.replace('.lpf(1700)', '.lpf(  3400 /* keep 3400 */  )')
  const session = createSession(text)
  session.setControl(1, 'lpf', 160)
  session.setControl(keys, 'lpf', 16000)
  session.setControl(4, 'lpf', 420)
  const expected = text.replace('  3400 ', '  160 ').replace('.lpf(3400)', '.lpf(16000)').replace('.lpf(4400)', '.lpf(420)')
  assert.equal(session.project.source, expected)
  assert.equal(session.undo()?.index, 4)
  assert.equal(session.undo()?.index, keys)
  assert.equal(session.controlAt(keys, 'lpf'), 3400)
  session.setControl(keys, 'lpf', 2000)
  assert.equal(session.canRedo, false)
  session.undo()
  session.undo()
  assert.equal(session.project.source, text)
})

test('invalid edits leave the running project intact and monitoring stays local', () => {
  const session = createSession(source)
  const mix = monitorMix(session.project)
  const initial = session.project
  for (const value of [NaN, Infinity, 0, 159, 1200.5, 16001]) {
    assert.throws(() => session.setControl(keys, 'lpf', value), RangeError)
  }
  assert.throws(() => session.setControl(99, 'lpf', 1200), RangeError)
  assert.equal(session.project, initial)
  assert.equal(session.canUndo, false)
  mix.channels[keys].muted = true
  session.setControl(keys, 'lpf', 1200)
  assert.equal(session.project.source, source.replace('.lpf(3400)', '.lpf(1200)'))
  session.undo()
  assert.equal(session.project.source, source)
  assert.equal(mix.audible(keys), false)
})

test('a tempo change writes setcpm, joins one undo step and keeps every track', () => {
  const session = createSession(source)
  const before = session.project
  session.setTempo(120.5)
  assert.equal(session.project.source, source.replace('setcpm(26)', 'setcpm(30.125)'))
  assert.equal(session.project.bpm, 120.5)
  assert.deepEqual(session.project.tracks.map(track => track.id), before.tracks.map(track => track.id))
  session.setTempo(121)
  session.setTempo(122)
  assert.equal(session.undo()?.kind, 'tempo')
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
  session.redo()
  assert.equal(session.project.bpm, 122)
  // The tempo it already has writes nothing.
  const applied = session.project.source
  session.setTempo(122)
  assert.equal(session.project.source, applied)
  for (const bpm of [44.9, 200.1, NaN, Infinity]) assert.throws(() => session.setTempo(bpm), /45 to 200/)
  session.setDraft('note(')
  assert.throws(() => session.setTempo(100), /draft/)
})

test('a project without a tempo gets one under its name, or on top', () => {
  const track = 'note("c4").s("sine")'
  for (const [text, expected] of [
    [`// Song\n${track}\n`, `// Song\nsetcpm(25)\n${track}\n`],
    [`// Song\r\n${track}\r\n`, `// Song\r\nsetcpm(25)\r\n${track}\r\n`],
    [track, `setcpm(25)\n${track}`],
    ['\uFEFF' + track, `\uFEFFsetcpm(25)\n${track}`],
    [`/* Notes */ stack(\n  // Lead\n  ${track}\n)`, `setcpm(25)\n/* Notes */ stack(\n  // Lead\n  ${track}\n)`],
  ]) {
    const session = createSession(text)
    const { title } = session.project
    session.setTempo(100)
    assert.equal(session.project.source, expected)
    assert.equal(session.project.bpm, 100)
    assert.equal(session.project.title, title)
    session.undo()
    assert.equal(session.project.source, text)
  }
})
