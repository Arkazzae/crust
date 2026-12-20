import assert from 'node:assert/strict'
import test from 'node:test'
import {compile, demo, updateTrack} from './music.js'

test('Glass Prelude opens as five tracks with eight editable bars each', () => {
  const project = compile(demo())
  assert.equal(project.tracks.length, 5)
  for (const track of project.tracks) {
    assert.equal(track.bars.length, 8)
    assert.ok(track.bars.every(bar => bar.length === 16))
  }
})

test('turning Cutoff changes just the selected argument and preserves note events', () => {
  const project = compile(demo())
  const keys = project.tracks.find(track => track.name === 'Glass Keys')
  assert.equal(keys.values.lpf, 3400)
  const source = updateTrack(project, keys, {lpf: 1200})
  assert.equal(source, project.src.replace('.lpf(3400)', '.lpf(1200)'))
  const edited = compile(source).tracks[keys.i]
  assert.equal(edited.values.lpf, 1200)
  assert.deepEqual(edited.events, keys.events)
  const events = edited.pattern.queryArc(0, 8)
  assert.ok(events.length > 0)
  assert.ok(events.every(event => event.value.cutoff === 1200))
})

test('the preview rejects unsupported calls and nonliteral controls', () => {
  assert.throws(() => compile('alert(0)'), /does not execute arbitrary JavaScript/)
  assert.throws(() => compile(demo().replace('.lpf(3400)', '.lpf(f())')), /single literal/)
})
