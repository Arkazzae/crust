import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score } from '../src/audio/score.ts'
import { control, format, fromFraction } from '../src/devices/controls.ts'
import { devices, presetChanges, presetOf, spoken } from '../src/devices/devices.ts'
import { identity } from '../src/project/identity.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2
const pad = 3
const auraLine = '\n    .delay(0.29).delaytime(0.37).room(0.49)'
const ids = (session: ReturnType<typeof createSession>) => session.project.tracks.map(t => [t.id, ...t.clips].join())

test('a preset is one revision and undo restores the exact text', () => {
  const session = createSession(source)
  const before = ids(session)
  const aura = devices.find(item => item.id === 'aura')!
  session.setControls(keys, presetChanges(aura, 'Wide hall'), 'delay')
  assert.equal(session.project.source, source.replace(auraLine, '\n    .delay(0.13).delaytime(0.56).room(0.73)'))
  assert.equal(presetOf(aura, { delay: 0.13, delaytime: 0.56, room: 0.73 }), 'Wide hall')
  assert.deepEqual(ids(session), before)
  const restored = session.undo()
  assert.deepEqual(restored, { index: keys, bar: 0, kind: 'control', control: 'delay' })
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
})

test('switching a device off removes its line and switching it on writes it back', () => {
  const session = createSession(source)
  const before = ids(session)
  session.setControls(keys, { delay: null, delaytime: null, room: null })
  const off = source.replace(auraLine, '')
  assert.equal(session.project.source, off)
  assert.equal(session.project.tracks[keys].controls.delay, undefined)
  assert.deepEqual(ids(session), before)
  // A device that ends its track keeps the comma that separates the tracks.
  session.setControls(pad, { lpf: null, lpq: null, hpf: null })
  assert.equal(session.project.source, off.replace('\n    .lpf(1280).lpq(0.6).hpf(80),', ','))
  session.setControls(keys, { delay: 0.29, delaytime: 0.37, room: 0.49 })
  assert.equal(session.project.source, off.replace('\n    .lpf(1280).lpq(0.6).hpf(80),', ',')
    .replace('.postgain(0.83),', '.postgain(0.83)' + auraLine + ','))
  for (let i = 0; i < 3; i++) session.undo()
  assert.equal(session.project.source, source)
  assert.deepEqual(ids(session), before)
})

test('a new device follows the track indentation, or the line of a one-line track', () => {
  const session = createSession(source)
  session.setControls(keys, { vib: 2, vibmod: 0.13, release: 0.27 }, 'vib')
  assert.equal(session.project.source, source.replace('.postgain(0.83),', '.postgain(0.83)\n    .vib(2).vibmod(0.13),'))
  const hap = session.project.tracks[keys].pattern.queryArc(0, 1)[0]
  assert.equal(hap.value.vib, 2)
  assert.equal(hap.value.vibmod, 0.13)

  const single = createSession('note("c4 e4").s("sine") // lead')
  single.setControls(0, { lpf: 3400, lpq: 2.2, hpf: 90 })
  assert.equal(single.project.source, 'note("c4 e4").s("sine").lpf(3400).lpq(2.2).hpf(90) // lead')
  single.setControls(0, { lpf: null, lpq: null, hpf: null })
  assert.equal(single.project.source, 'note("c4 e4").s("sine") // lead')
})

test('repeats and size stay out of the source until they differ from what SuperDough plays', () => {
  const session = createSession(source)
  const aura = devices.find(item => item.id === 'aura')!
  const echo = { delay: 0.29, delaytime: 0.37, room: 0.49 }
  // A project from before these dials, or one that writes the defaults out, still matches its preset.
  assert.equal(presetOf(aura, echo), 'Night tunnel')
  assert.equal(presetOf(aura, { ...echo, delayfeedback: 0.5, roomsize: 2 }), 'Night tunnel')
  assert.equal(presetOf(aura, { ...echo, roomsize: 3 }), undefined)
  assert.deepEqual(spoken(aura, { ...echo, delayfeedback: 0.5, roomsize: 2 }), echo)
  assert.deepEqual(spoken(aura, { ...echo, delayfeedback: 0.8, roomsize: 2 }), { ...echo, delayfeedback: 0.8 })
  session.setControls(keys, presetChanges(aura, 'Endless hall'), 'delay')
  assert.match(session.project.source, /\.delay\(0\.1\)\.delaytime\(0\.6\)\.room\(0\.8\)[^,]*\.roomsize\(8\)/)
  // The next preset takes the size out again.
  session.setControls(keys, presetChanges(aura, 'Night tunnel'), 'delay')
  assert.equal(session.project.source.includes('roomsize'), false)
})

test('a removal never moves punctuation into a comment', () => {
  const text = source.replace('.room(0.55)\n', '.room(0.55) // wet\n')
  const session = createSession(text)
  session.setControls(pad, { lpf: null, lpq: null, hpf: null })
  assert.equal(session.project.source, text.replace('.lpf(1280).lpq(0.6).hpf(80),', ','))
  session.undo()
  assert.equal(session.project.source, text)
})

test('calls after a removed device keep their line, even below a comment', () => {
  for (const comment of [' // wet', '']) {
    const text = `note("c4").s("sine")\n  .room(0.5)${comment}\n  .lpf(3400).lpq(2).hpf(90).gain(0.5)\n`
    const session = createSession(text)
    session.setControls(0, { lpf: null, lpq: null, hpf: null })
    assert.equal(session.project.source, `note("c4").s("sine")\n  .room(0.5)${comment}\n  .gain(0.5)\n`)
    assert.deepEqual(Object.keys(session.project.tracks[0].controls), ['room', 'gain'])
  }
})

test('values are written at the precision of each control', () => {
  const session = createSession(source)
  const drag = session.beginControl(keys, 'delay')
  drag.move(0.1 + 0.2)
  drag.finish()
  assert.match(session.project.source, /\.delay\(0\.3\)\.delaytime/)
  assert.equal(format(control('crush'), fromFraction(control('crush'), 0.5)), '10')
  assert.equal(format(control('lpf'), fromFraction(control('lpf'), 0.5)), '1600')
  assert.throws(() => session.setControl(keys, 'crush', 12.5), RangeError)
  assert.throws(() => session.setControl(keys, 'room', 0.96), RangeError)
  assert.throws(() => session.setControl(keys, 'fast', 2), RangeError)
  session.setControl(keys, 'gain', 0.5)
  assert.match(session.project.source, /\.gain\(0\.5\)\.pan\(0\.5\)\.orbit\(2\)/)
})

test('an imported value outside a dial survives edits to other controls', () => {
  const text = source.replace('.lpq(2.2)', '.lpq(15)')
  const session = createSession(text)
  session.setControl(keys, 'lpf', 1200)
  assert.equal(session.controlAt(keys, 'lpq'), 15)
  assert.equal(session.project.source, text.replace('.lpf(3400)', '.lpf(1200)'))
})

test('a gesture on a missing control auditions it and writes the call on release', () => {
  const session = createSession(source)
  const project = session.project
  const drag = session.beginControl(keys, 'vib', 2)
  assert.equal(drag.initial, 2)
  drag.move(4.5)
  assert.equal(session.project, project)
  assert.equal(session.controlAt(keys, 'vib'), 4.5)
  assert.equal(session.audibleTracks[keys].pattern.queryArc(0, 1)[0].value.vib, 4.5)
  drag.finish()
  assert.equal(session.project.source, source.replace('.postgain(0.83),', '.postgain(0.83)\n    .vib(4.5),'))
  const idle = session.beginControl(keys, 'vibmod', 0.13)
  idle.finish()
  assert.equal(session.project.source, source.replace('.postgain(0.83),', '.postgain(0.83)\n    .vib(4.5),'))
})

test('projects saved with a starting cutoff keep it as a starting value', () => {
  const opened = score(source)
  const saved = opened.tracks.map(track => ({ id: track.id, clips: track.clips, initialCutoff: 1234 }))
  const reopened = score(source, undefined, saved)
  assert.deepEqual(reopened.tracks[keys].initial, { lpf: 1234 })
  assert.deepEqual(identity(saved[0]), { id: saved[0].id, clips: saved[0].clips, initial: { lpf: 1234 } })
  assert.equal(opened.tracks[keys].initial?.delay, 0.29)
})
