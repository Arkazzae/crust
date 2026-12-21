import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { score } from '../src/audio/score.ts'
import { crc32, zip } from '../src/export/zip.ts'
import { getADSRValues } from 'superdough/helpers.mjs'
import { novaSections, shapes } from '../src/devices/devices.ts'
import { playedEnvelope } from '../src/project/instruments.ts'
import { synths } from '../src/project/read.ts'
import {
  baseOf, isAudioFile, isMidiFile, isOwnName, keptBy, nameProblem, speedFor, suggestName,
} from '../src/project/samples.ts'
import { isHit, sampleSounds } from '../src/project/sounds.ts'
import { createSession } from '../src/session/session.ts'

const demo = readFileSync('src/project/glass-prelude.strudel', 'utf8')

test('own sample names are lowercase words that no Crust or REPL sound already has', () => {
  for (const name of ['vox', 'kick_01', 'take_3', 'my_gm_piano', 'bd_sample']) assert.ok(isOwnName(name), name)
  for (const name of [...synths, ...sampleSounds.map(item => item.name)]) assert.equal(isOwnName(name), false, name)
  // The REPL's drum machines, soundfonts, wavetables, ZZFX and default banks.
  for (const name of ['bd', 'hh', 'tr808_bd', 'rolandtr909_hh', 'gm_acoustic_bass', 'wt_digital', 'z_sine', 'casio',
    'mridangam_ka', 'Kick', 'k', '1kick', 'kick-1', 'a'.repeat(33)]) assert.equal(isOwnName(name), false, name)
  assert.equal(nameProblem('vox', new Set(['vox'])), 'This project already has a sample called vox.')
  assert.equal(nameProblem('sine'), 'sine is a sound Crust or the Strudel REPL already has. Choose another name.')
  assert.equal(nameProblem('Kick'), 'Use 2 to 32 lowercase letters, digits or _, starting with a letter.')
})

test('a file name suggests a free sample name', () => {
  const taken = new Set(['kick_01'])
  assert.equal(suggestName('Kick 01.WAV', taken), 'kick_01_2')
  assert.equal(suggestName('bd.wav', taken), 'bd_sample')
  assert.equal(suggestName('gm_piano.wav', taken), 'my_gm_piano')
  assert.equal(suggestName('808 Snare.flac', taken), 'sample_808_snare')
  assert.equal(suggestName('Ünïcode vox.mp3', taken), 'unicode_vox')
  for (const file of ['x.wav', '_.wav', '.wav', 'a'.repeat(80) + '.ogg', 'Wt_digital.wav', 'my bd.wav', 'gm_kick_bd.wav']) {
    const name = suggestName(file, taken)
    assert.ok(isOwnName(name) && !taken.has(name), `${file} → ${name}`)
  }
})

test('a base note is a speed the REPL plays the same way, and only whole semitones read back', () => {
  assert.equal(speedFor(36), 1)
  assert.equal(speedFor(48), 0.5)
  assert.equal(speedFor(60), 0.25)
  assert.equal(speedFor(57), 0.297302)
  for (let note = 24; note <= 96; note++) assert.equal(baseOf(speedFor(note)), note)
  assert.equal(baseOf(0.3), undefined)
  assert.equal(baseOf(0), undefined)
})

test('audio files are told from MIDI files, which may carry an audio type', () => {
  assert.ok(isAudioFile({ name: 'take.WAV', type: '' }))
  assert.ok(isAudioFile({ name: 'loop.flac', type: 'audio/flac' }))
  assert.ok(isAudioFile({ name: 'clip', type: 'audio/mpeg' }))
  assert.ok(isMidiFile({ name: 'song.mid', type: 'audio/midi' }))
  assert.equal(isAudioFile({ name: 'song.mid', type: 'audio/midi' }), false)
  assert.equal(isAudioFile({ name: 'song', type: 'audio/x-midi' }), false)
  assert.equal(isAudioFile({ name: 'cover.png', type: 'image/png' }), false)
})

test('a sample track plays its file without an envelope, and a rename changes every track that uses it', () => {
  const session = createSession(demo)
  session.addSampleTrack('vox', 57, 2)
  const track = session.project.tracks.at(-1)!
  assert.equal(track.name, 'Vox')
  assert.equal(track.synth, 'vox')
  assert.deepEqual(Object.fromEntries(Object.entries(track.controls).map(([key, arg]) => [key, arg!.value])),
    { gain: 0.8, pan: 0.5, orbit: 5, speed: 0.297302 })
  assert.equal(isHit(track.synth, track.controls), false)
  assert.deepEqual(track.events.map(event => [event.start, event.note]), [[2, 'a3']])
  session.setControls(0, {}, undefined, 'vox')
  const before = session.project.source
  session.renameSound('vox', 'voice')
  assert.deepEqual(session.project.tracks.map(item => item.synth).filter(name => name.startsWith('vo')), ['voice', 'voice'])
  assert.equal(session.project.source, before.replaceAll('.s("vox")', '.s("voice")'))
  session.undo()
  assert.equal(session.project.source, before)
  assert.throws(() => session.renameSound('vox', 'Voice'), /Choose a name/)
  session.addSampleTrack('kick_one', undefined, 0)
  const kick = session.project.tracks.at(-1)!
  assert.ok(isHit(kick.synth, kick.controls))
  assert.equal(kick.events[0].note, 'c2')
  // A file Crust never saw is still a valid name. Its track stays silent until the file is loaded.
  assert.equal(score(demo.replace('.s("triangle")', '.s("someone_elses")')).tracks[2].synth, 'someone_elses')
  assert.throws(() => score(demo.replace('.s("triangle")', '.s("bd")')), /Choose one sound/)
})

test('the zip archive stores files that any unzip tool reads back', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
  const audio = new Uint8Array(5000).map((_, i) => (i * 7) % 256)
  const files = unzipSync(zip([
    { name: 'Song.strudel', data: new TextEncoder().encode('note("c2").s("vox")') },
    { name: 'samples/vox/vox.wav', data: audio },
    { name: 'Żółw.txt', data: new Uint8Array() },
  ], new Date(2026, 11, 21, 12, 30)))
  assert.deepEqual(Object.keys(files), ['Song.strudel', 'samples/vox/vox.wav', 'Żółw.txt'])
  assert.deepEqual(files['samples/vox/vox.wav'], audio)
  assert.equal(new TextDecoder().decode(files['Song.strudel']), 'note("c2").s("vox")')
})

test('the Inspector shows the envelope SuperDough plays, whichever calls a track has', () => {
  const values = [0.2, 0.3, 0.5, 0.4]
  for (let mask = 0; mask < 16; mask++) {
    const calls = values.map((value, i) => mask & (1 << i) ? value : undefined)
    assert.deepEqual(playedEnvelope(calls, true), getADSRValues(calls), `sample ${mask}`)
    assert.deepEqual(playedEnvelope(calls, false), getADSRValues(calls, 'linear', [0.001, 0.05, 0.6, 0.01]), `synth ${mask}`)
  }
})

test('a sample starts before it ends, in the source and while a fader moves', () => {
  assert.throws(() => score(demo.replace('.s("triangle")', '.s("vox").begin(0.5).end(0.5)')), /smaller than \.end\(\)/)
  const session = createSession(demo)
  session.addSampleTrack('vox', undefined, 0)
  const index = session.project.tracks.length - 1
  session.setControl(index, 'end', 0.4)
  session.setControl(index, 'begin', 0.9)
  assert.equal(session.project.tracks[index].controls.begin!.value, 0.399)
  const drag = session.beginControl(index, 'end', 1)
  drag.move(0.1)
  assert.equal(session.controlAt(index, 'end'), 0.4)
  drag.finish()
  session.setControl(index, 'end', 0)
  assert.equal(session.project.tracks[index].controls.end!.value, 0.4)
})

test('Nova shapes an own sample with the modules it offers sampled instruments', () => {
  for (const part of novaSections) {
    assert.equal(shapes(part, 'vox'), shapes(part, 'piano'), part.name)
  }
  assert.ok(novaSections.some(part => shapes(part, 'vox')))
  assert.ok(novaSections.some(part => !shapes(part, 'vox')))
})

test('only the files a project plays count against its limits, each once', () => {
  const item = (name: string, hash: string, seconds: number) => ({ name, hash, file: name + '.wav', type: 'audio/wav', seconds, bytes: 1000 })
  const kept = [item('take', 'a'.repeat(64), 9), item('take_2', 'b'.repeat(64), 9), item('kick', 'c'.repeat(64), 1), item('kick_copy', 'c'.repeat(64), 1)]
  // A take undone leaves its file for redo, and it stops counting. Two names of one file count once.
  assert.deepEqual(keptBy(kept, ['take_2', 'kick', 'kick_copy']), { count: 2, seconds: 10 })
  assert.deepEqual(keptBy(kept, []), { count: 0, seconds: 0 })
  // The file being added again is left out, so it is not counted twice.
  assert.deepEqual(keptBy(kept, ['take', 'take_2', 'kick'], 'a'.repeat(64)), { count: 2, seconds: 10 })
})
