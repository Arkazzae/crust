import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score, monitorMix } from '../src/audio/score.ts'
import { readProject } from '../src/project/read.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')

test('Glass Prelude uses the mockup tempo, tracks and eight-cycle score', () => {
  const project = score(source)
  assert.equal(project.title, 'Glass Prelude')
  assert.equal(project.bpm, 104)
  assert.deepEqual(project.tracks.map(track => track.events.length), [14, 14, 128, 12, 30])
  const mix = monitorMix(project)
  const events = mix.pattern().queryArc(0, 8)
  assert.equal(events.length, 198)
  const keys = events.filter(hap => hap.value.orbit === 2)
  assert.equal(keys.length, 128)
  keys.forEach((hap, step) => {
    assert.equal(Number(hap.whole.begin), step / 16)
    assert.equal(Number(hap.duration), 1 / 16)
    assert.equal(hap.value.cutoff, 3400)
  })
})

test('parameter ranges point to the source arguments on the selected track', () => {
  const project = readProject(source)
  const track = project.tracks.find(track => track.name === 'Glass Keys')!
  const cutoff = track.controls.lpf!
  assert.equal(source.slice(cutoff.start, cutoff.end), '3400')
  const edited = source.slice(0, cutoff.start) + '1200' + source.slice(cutoff.end)
  assert.equal(edited, source.replace('.lpf(3400)', '.lpf(1200)'))
  const next = score(edited)
  assert.ok(next.tracks[2].pattern.queryArc(0, 8).every(hap => hap.value.cutoff === 1200))
  assert.deepEqual(next.tracks[2].events, score(source).tracks[2].events)
})

test('the demo reader rejects executable input and unknown or invalid controls', () => {
  for (const arg of ['.lpf(f())', '.lpf(999999)', '.lpf(300).lpf(400)', '.unknown(1)', '["lpf"](1)']) {
    assert.throws(() => readProject(source.replace('.lpf(3400)', arg)))
  }
  assert.throws(() => readProject('alert(0)'))
  assert.throws(() => readProject(source + '\nalert(0)'))
  assert.throws(() => readProject(source.replace('c4 e4', 'c4*99999 e4')))
})

test('monitoring does not modify the source or the original pattern', () => {
  const project = score(source)
  const mix = monitorMix(project)
  mix.channels[2].solo = true
  assert.deepEqual(mix.channels.map((_, i) => mix.audible(i)), [false, false, true, false, false])
  mix.channels[2].muted = true
  assert.equal(mix.audible(2), false)
  assert.equal(project.source, source)
  assert.equal(project.tracks[2].controls.gain?.value, 0.54)
})
