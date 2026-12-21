import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score } from '../src/audio/score.ts'
import { devices, presetChanges, presetOf } from '../src/devices/devices.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const nova = devices.find(item => item.id === 'nova')!
const keys = 2

test('Nova sounds and modules are ordinary Strudel calls that reach every event', () => {
  const project = score('note("c4 e4").s("supersaw").unison(7).detune(0.3).spread(0.8).fm(2).fmh(1.5).fmdecay(0.2)'
    + '.lpf(900).lpenv(3).lpattack(0.01).lpdecay(0.3).lprate(2).lpdepth(0.5).penv(12).pattack(0.001).pdecay(0.1)'
    + '.phaser(0.5).phaserdepth(0.6).phasercenter(1200).tremolo(4).tremolodepth(0.5)'
    + '.compressor(-12).compressorRatio(4).compressorRelease(0.1)')
  const value = project.tracks[0].pattern.queryArc(0, 1)[0].value as Record<string, unknown>
  assert.equal(value.s, 'supersaw')
  for (const [key, expected] of Object.entries({
    unison: 7, detune: 0.3, spread: 0.8, fmi: 2, fmh: 1.5, fmdecay: 0.2, lpenv: 3, lprate: 2, lpdepth: 0.5,
    penv: 12, pdecay: 0.1, phaserrate: 0.5, phasercenter: 1200, tremolo: 4, compressor: -12, compressorRatio: 4,
  })) assert.equal(value[key], expected, key)
  for (const sound of ['pulse', 'white', 'pink', 'brown']) score(`note("c4").s("${sound}")`)
  assert.throws(() => score('note("c4").s("supersaw").unison(2.5)'), /whole number/)
  assert.throws(() => score('note("c4").s("sine").penv(60)'), /between -48 and 48/)
})

test('a Nova preset changes the sound and its modules in one revision', () => {
  const session = createSession(source)
  session.setControls(keys, presetChanges(nova, 'Hyper saw'), undefined, 'supersaw')
  const track = session.project.tracks[keys]
  assert.equal(track.synth, 'supersaw')
  assert.match(session.project.source, /\.s\("supersaw"\)/)
  const values = Object.fromEntries(Object.entries(track.controls).map(([key, arg]) => [key, arg.value]))
  assert.equal(presetOf(nova, values, track.synth), 'Hyper saw')
  assert.equal(presetOf(nova, values, 'sawtooth'), undefined)

  // Another preset switches off the modules it leaves out.
  session.setControls(keys, presetChanges(nova, 'Glass FM'), undefined, 'sine')
  assert.doesNotMatch(session.project.source, /unison|lpenv/)
  assert.match(session.project.source, /\.fm\(3\.5\)\.fmh\(3\.5\)\.fmdecay\(0\.6\)/)
  session.undo()
  session.undo()
  assert.equal(session.project.source, source)

  session.setSound(keys, 'pulse')
  assert.equal(session.project.source, source.replace('.s("triangle")', '.s("pulse")'))
  assert.throws(() => session.setSound(keys, 'bd'), /Choose one of/)
  // A sampled instrument the Strudel REPL knows is a sound too.
  session.setSound(keys, 'piano')
  assert.equal(session.project.source, source.replace('.s("triangle")', '.s("piano")'))
})
