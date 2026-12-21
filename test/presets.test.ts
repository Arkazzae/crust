import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { devices, presetOf, presetsOf, userPresets } from '../src/devices/devices.ts'
import {
  deletePreset, importPresets, loadPresets, persistPresets, presetFile, readPresets, savePreset,
} from '../src/devices/presets.ts'
import { createSession } from '../src/session/session.ts'

const aura = devices.find(item => item.id === 'aura')!
const nova = devices.find(item => item.id === 'nova')!
const hall = { delay: 0.2, delaytime: 0.5, room: 0.8 }

test('saved presets join the built-in ones, persist and leave again', () => {
  const written: unknown[] = []
  persistPresets(list => written.push(list))
  loadPresets([])
  savePreset(aura, 'My hall', hall)
  savePreset(nova, 'Fat saw', { sound: 'supersaw', unison: 9 })
  assert.deepEqual(Object.keys(presetsOf(aura)).slice(-2), ['Tape echo', 'My hall'])
  assert.equal(presetOf(aura, hall), 'My hall')
  assert.equal(presetOf(nova, { unison: 9 }, 'supersaw'), 'Fat saw')
  assert.equal(written.length, 2)

  // Saving the same name again replaces the preset.
  savePreset(aura, 'My hall', { ...hall, room: 0.5 })
  assert.equal(userPresets().length, 2)
  assert.equal(presetsOf(aura)['My hall'].room, 0.5)

  const file = presetFile()
  deletePreset('aura', 'My hall')
  assert.equal(presetsOf(aura)['My hall'], undefined)
  assert.equal(importPresets(JSON.parse(file)), 2)
  assert.equal(presetsOf(aura)['My hall'].room, 0.5)
  loadPresets([])
  persistPresets(() => {})
})

test('presets from files and storage are checked before use', () => {
  const file = (presets: unknown[]) => ({ format: 'crust-presets', version: 1, presets })
  assert.throws(() => readPresets({ presets: [] }), /Crust presets file/)
  assert.throws(() => readPresets(file([{ device: 'reverb', name: 'A', values: {} }])), /no device/)
  assert.throws(() => readPresets(file([{ device: 'aura', name: 'Wide hall', values: hall }])), /already has/)
  assert.throws(() => readPresets(file([{ device: 'aura', name: 'A', values: { ...hall, room: 2 } }])), /from 0 to 0.95/)
  assert.throws(() => readPresets(file([{ device: 'aura', name: 'A', values: { delay: 0.2 } }])), /every control/)
  assert.throws(() => readPresets(file([{ device: 'aura', name: 'A', values: { ...hall, lpf: 300 } }])), /no control lpf/)
  assert.throws(() => readPresets(file([{ device: 'aura', name: 'A', values: { ...hall, sound: 'sine' } }])), /sound/)
  assert.throws(() => readPresets(file([{ device: 'nova', name: 'A', values: { unison: 3 } }])), /a sound/)
  assert.throws(() => readPresets(file([{ device: 'nova', name: 'x'.repeat(41), values: { sound: 'sine' } }])), /1 to 40/)
  assert.deepEqual(readPresets(file([{ device: 'nova', name: '  Two   words ', values: { sound: 'pink' } }])),
    [{ device: 'nova', name: 'Two words', values: { sound: 'pink' } }])

  // One stored preset that no longer fits does not hide the others.
  loadPresets([{ device: 'aura', name: 'Old', values: { ...hall, room: 3 } }, { device: 'aura', name: 'Fine', values: hall }])
  assert.deepEqual(userPresets().map(entry => entry.name), ['Fine'])
  loadPresets('nonsense')
  assert.deepEqual(userPresets(), [])
})

test('new instruments write their Nova calls on a third line', () => {
  const session = createSession(readFileSync('src/project/glass-prelude.strudel', 'utf8'))
  session.addTrack('saw')
  const track = session.project.tracks.at(-1)!
  assert.equal(track.name, 'Hyper Saw')
  assert.equal(track.synth, 'supersaw')
  assert.match(session.project.source, /\.gain\(0\.3\)\.pan\(0\.5\)\.orbit\(5\)\n {4}\.unison\(7\)\.detune\(0\.3\)\.spread\(0\.85\)\n\)/)
  session.addTrack('hat')
  assert.equal(session.project.tracks.at(-1)!.controls.hpf?.value, 7000)
})
