import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { monitorMix, score } from '../src/audio/score.ts'
import { novaSections } from '../src/devices/devices.ts'
import { readPresets } from '../src/devices/presets.ts'
import { instruments } from '../src/project/instruments.ts'
import { defaultTarget } from '../src/project/orbits.ts'
import { synths } from '../src/project/read.ts'
import { checkMap, isHit, keyMidi, packs, packsFor, pathsOf, sampleHost, sampleOf, sampleSounds, takesFor } from '../src/project/sounds.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const vcsl = packs.vcsl
const piano = packs.piano

// The smallest map that still lists every VCSL sound in the catalog.
function vcslMap(change: (map: Record<string, unknown>) => void = () => {}) {
  const map: Record<string, unknown> = { _base: 'https://example.com/elsewhere/', unrelated: ['Other/x.wav'] }
  for (const sound of sampleSounds.filter(item => item.pack === 'vcsl')) {
    map[sound.name] = sound.pitched
      ? { c4: [`Folder/${sound.name} C4.wav`], g4: `Folder/${sound.name} G4.wav` }
      : [`Folder/${sound.name}-1.wav`, `Folder/${sound.name}-2.wav`]
  }
  change(map)
  return JSON.stringify(map)
}

test('a track can name a sampled instrument the Strudel REPL knows', () => {
  for (const name of ['piano', 'bassdrum1', 'marimba']) {
    const project = score(`note("c2 e2").s("${name}")`)
    assert.equal(project.tracks[0].synth, name)
  }
  assert.throws(() => score('note("c2").s("bd")'), /a sampled instrument such as piano or bassdrum1/)
  assert.throws(() => score('note("c2").s("https://example.com/x.wav")'), /Choose one sound/)
})

test('the catalog lists each sound once, from a pack with a stated licence on the one host', () => {
  const names = sampleSounds.map(item => item.name)
  assert.equal(new Set(names).size, names.length)
  for (const name of names) assert.equal((synths as readonly string[]).includes(name), false, name)
  for (const pack of Object.values(packs)) {
    assert.ok(pack.map.startsWith(sampleHost) && pack.base.startsWith(sampleHost), pack.id)
    assert.ok(pack.licence && pack.credit && pack.source.startsWith('https://'), pack.id)
  }
  assert.deepEqual(packsFor(['piano', 'marimba', 'hihat', 'sine']).map(pack => pack.id), ['piano', 'vcsl'])
  assert.equal(isHit('sbd'), true)
  assert.equal(isHit('bassdrum1'), true)
  assert.equal(isHit('piano'), false)
  assert.equal(isHit('sine'), false)
  // Every template plays a local synth or a listed sample.
  for (const item of instruments) {
    assert.ok((synths as readonly string[]).includes(item.synth) || sampleOf(item.synth), item.key)
  }
})

test('a sample map keeps only the listed sounds and plain paths inside its folder', () => {
  const banks = checkMap(vcsl, vcslMap())
  assert.equal('unrelated' in banks, false)
  assert.equal('_base' in banks, false)
  assert.deepEqual(banks.marimba, { c4: ['Folder/marimba C4.wav'], g4: ['Folder/marimba G4.wav'] })
  assert.deepEqual(banks.hihat, ['Folder/hihat-1.wav', 'Folder/hihat-2.wav'])
  const pianoMap = JSON.stringify({ piano: { A0: 'A0v8.mp3', C4: ['C4v8.mp3'], 'F#4': 'Fs4v8.mp3' } })
  assert.deepEqual(checkMap(piano, pianoMap).piano, { A0: ['A0v8.mp3'], C4: ['C4v8.mp3'], 'F#4': ['Fs4v8.mp3'] })
})

test('a sound loads only the takes its notes use, picked as SuperDough picks them', () => {
  assert.deepEqual(['A0', 'C4', 'c4', 'F#4', 'Ds4', 'Bb3', 'C-1', 'x', 'c10'].map(keyMidi), [21, 60, 60, 66, 63, 58, 0, undefined, undefined])
  // A hit plays its first take whatever the note.
  assert.deepEqual(takesFor(['a.wav', 'b.wav'], [36, 60]), ['a.wav'])
  const bank = { A0: ['A0.mp3'], C4: ['C4.mp3', 'C4b.mp3'], 'D#4': ['Ds4.mp3'], 'F#4': ['Fs4.mp3'], A4: ['A4.mp3'] }
  assert.deepEqual(takesFor(bank, []), {})
  assert.deepEqual(takesFor(bank, [60, 61]), { C4: ['C4.mp3'] })
  assert.deepEqual(takesFor(bank, [64]), { 'D#4': ['Ds4.mp3'] })
  // C#4 is as close to C4 as to D4. The key listed first wins, as in SuperDough.
  assert.deepEqual(takesFor({ C4: ['c.mp3'], D4: ['d.mp3'] }, [61]), { C4: ['c.mp3'] })
  assert.deepEqual(takesFor({ D4: ['d.mp3'], C4: ['c.mp3'] }, [61]), { D4: ['d.mp3'] })
  assert.deepEqual(Object.keys(takesFor(bank, [80, 20, 66])), ['A0', 'F#4', 'A4'])
  assert.deepEqual(pathsOf({ C4: ['x.mp3'], D4: ['x.mp3'] }), ['x.mp3'])
})

test('a sample map that points elsewhere or looks wrong is refused', () => {
  const bad = (value: unknown) => vcslMap(map => { map.hihat = [value] })
  for (const path of ['../x.wav', 'Folder/../../x.wav', '/x.wav', 'https://example.com/x.wav', '//example.com/x.wav',
    'x.wav?track=1', 'x.wav#1', 'Folder\\x.wav', '', 42]) {
    assert.throws(() => checkMap(vcsl, bad(path)), /unexpected file name|outside its folder/, String(path))
  }
  assert.throws(() => checkMap(vcsl, '<html>'), /not valid JSON/)
  assert.throws(() => checkMap(vcsl, '[]'), /unexpected shape/)
  assert.throws(() => checkMap(vcsl, vcslMap(map => { delete map.clap })), /no clap \(clap\)/)
  assert.throws(() => checkMap(vcsl, vcslMap(map => { map.hihat = [] })), /no hi-hat/)
  assert.throws(() => checkMap(vcsl, vcslMap(map => { map.marimba = { loud: ['x.wav'] } })), /unexpected notes for marimba/)
  assert.throws(() => checkMap(vcsl, ' '.repeat(1_000_001)), /larger than expected/)
})

test('an unloaded sample stays out of the live mix, and Pump prefers a pitched target to a sampled drum', () => {
  const text = source.replace('.s("triangle")', '.s("piano")')
  const session = createSession(text)
  const piano = session.project.tracks.findIndex(track => track.synth === 'piano')
  assert.ok(piano >= 0)
  const mix = monitorMix(session.project)
  const heard = (playable?: (track: typeof session.project.tracks[number]) => boolean) =>
    new Set(mix.pattern(undefined, playable).queryArc(0, session.project.length).map(hap => hap.value.s))
  assert.ok(heard().has('piano'))
  assert.equal(heard(track => track.synth !== 'piano').has('piano'), false)

  // With a sampled snare on bus 1, the kick's Pump skips it for the keys on bus 2.
  const drums = createSession(source.replace('.s("sine")', '.s("snare_modern")'))
  assert.equal(drums.project.tracks[1].synth, 'snare_modern')
  assert.equal(defaultTarget(drums.project.tracks, 0), 2)
})

test('a saved Nova preset keeps a sampled sound', () => {
  const [saved] = readPresets([{ device: 'nova', name: 'Felt', values: { sound: 'piano', lpenv: 2, lpattack: 0.01, lpdecay: 0.3 } }])
  assert.equal(saved.values.sound, 'piano')
  assert.throws(() => readPresets([{ device: 'nova', name: 'Felt', values: { sound: 'bd' } }]), /Check the sound of Felt/)
})

test('Nova shapes a sample with its filter and pitch envelopes, not with unison or FM', () => {
  const shapes = (id: string) => novaSections.find(item => item.id === id)!.sounds.includes('piano')
  assert.deepEqual(['filter', 'pitch', 'lfo', 'unison', 'pulse', 'fm'].map(shapes), [true, true, true, false, false, false])
})
