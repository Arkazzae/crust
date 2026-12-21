import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitorMix, score } from '../src/audio/score.ts'
import { readProject, SourceError } from '../src/project/read.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const at = (hz: number) => source.replace('.lpf(3400)', `.lpf(${hz})`)

test('a dial gesture and a Code apply share history and exact source ranges', () => {
  const session = createSession(source)
  session.setControl(2, 'lpf', 3030)
  const applied = session.project
  assert.equal(session.draft, at(3030))
  const next = at(1200).replace('// Glass Keys', '// Glass Keys\n  /* keep .lpf(3030) */')
  session.setDraft(next)
  assert.equal(session.project, applied)
  assert.equal(session.canUndo, false)
  assert.throws(() => session.setControl(2, 'lpf', 3000), /draft/)
  session.undo()
  assert.equal(session.draft, next)
  session.applyDraft(next.indexOf('1200'))
  assert.equal(session.dirty, false)
  assert.equal(session.project.source, next)
  assert.equal(session.project.tracks[0].pattern, applied.tracks[0].pattern)
  const events = session.project.tracks[2].pattern.queryArc(0, 8)
  assert.equal(events.length, 128)
  assert.ok(events.every(e => e.value.cutoff === 1200))
  assert.equal(session.undo()?.index, 2)
  assert.equal(session.controlAt(2, 'lpf'), 3030)
  session.undo()
  assert.equal(session.project.source, source)
  session.redo()
  session.redo()
  assert.equal(session.draft, next)
  session.setControl(2, 'lpf', 725)
  assert.equal(session.draft, next.replace('.lpf(1200)', '.lpf(725)'))
})

test('failed drafts preserve the audible revision, selection and redo branch', () => {
  const session = createSession(source)
  session.setControl(2, 'lpf', 3030)
  session.undo()
  const original = session.project
  for (const draft of [source.trimEnd().slice(0, -1), at(99999), source + '\nalert(0)']) {
    session.setDraft(draft)
    assert.throws(() => session.applyDraft(), SourceError)
    assert.equal(session.selected, 2)
    assert.equal(session.draft, draft)
    assert.equal(session.project, original)
    assert.equal(session.audibleTracks, original.tracks)
    session.revert()
    assert.equal(session.draft, source)
    assert.equal(session.canRedo, true)
  }
  session.redo()
  assert.equal(session.draft, at(3030))
})

test('the reader locates syntax and semantic errors in the untouched draft', () => {
  for (const [draft, token] of [
    [at(20001), '20001'],
    [source.replace('.lpf(3400)', '.unknown(1)'), 'unknown'],
    [source.replace('.lpf(3400)', '.lpf(fn())'), 'fn()'],
    [source.replace('setcpm(26)', 'setcpm(51)'), '51'],
    [source.replace('.lpf(3400)', '.lpf(3400))]'), ']'],
  ]) {
    assert.throws(() => readProject(draft), (error: unknown) =>
      error instanceof SourceError && draft.slice(error.start, error.end) === token)
  }
})

test('single tracks, tempo, changed notes and missing devices work across undo', () => {
  const session = createSession(source)
  const original = session.project
  const keys = original.tracks[2]
  const single = source.slice(keys.start, keys.end)
  session.setDraft(single)
  session.applyDraft()
  assert.equal(session.selected, 0)
  assert.equal(session.project.bpm, 120)
  assert.equal(session.project.tracks.length, 1)
  assert.deepEqual(session.project.tracks[0].events, keys.events)
  session.setDraft('setcpm(30)\nnote("[~ ~]*2").s("sine")')
  session.applyDraft()
  assert.equal(session.project.tracks[0].events.length, 0)
  assert.deepEqual(session.project.tracks[0].controls, {})
  session.undo()
  assert.equal(session.project.source, single)
  session.undo()
  assert.equal(session.selected, 2)
  assert.equal(session.project.bpm, 104)
  assert.equal(session.project.tracks.length, 5)
})

test('the reader bounds pattern work before playback and refuses executable input', () => {
  for (const text of [
    'x'.repeat(240_001), 'stack()', 'stack(...tracks)', 'setcpm(25)', 'play()',
    'note("~").s("sine").pan(1 / 2)', 'note("~").s("sine").constructor(1)',
    'note("~").s("sine").gain(0.1).gain(0.2)', 'note("~").s("gm_epiano1")',
    ...['~*0', '~*9', '~!9', '~*2*2', '[[[[~]*8]*8]*8]*8!8', '[[[[[[[~]]]]]]]', '<[~>]', '~'.repeat(20_001), '[_ ~]', '[~, _]']
      .map(line => `note("${line}").s("sine")`),
  ]) assert.throws(() => readProject(text), SourceError)
})

test('tempo and gain edits preserve local monitoring and reject stale gestures', () => {
  const session = createSession(source)
  const mix = monitorMix(session.project)
  mix.channels[0].muted = true
  mix.channels[2].solo = true
  const drag = session.beginControl(2, 'lpf')
  drag.move(2000)
  const next = at(1200).replace('setcpm(26)', 'setcpm(28)').replace('.gain(0.77)', '.gain(0.67)')
  session.setDraft(next)
  session.applyDraft()
  drag.finish()
  mix.update(session.project)
  assert.equal(session.project.source, next)
  assert.equal(session.project.bpm, 112)
  assert.equal(mix.audible(0), false)
  assert.equal(mix.channels[2].solo, true)
  assert.equal(session.project.tracks[1].controls.gain?.value, 0.67)
  mix.update(score('note("~").s("sine")'))
  assert.equal(mix.channels.length, 1)
  mix.reset()
  assert.equal(mix.channels[0].muted, false)
})
