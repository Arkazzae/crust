import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { quantize, validate } from '../src/devices/controls.ts'
import { devices, presetChanges, presetNames, presetOf, presetsOf, stepPreset, userPresets } from '../src/devices/devices.ts'
import { synths } from '../src/project/read.ts'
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
  assert.deepEqual(Object.keys(presetsOf(aura)).slice(-2), ['Long trail', 'My hall'])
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
  assert.deepEqual(readPresets(file([{ device: 'aura', name: 'Wide hall', values: hall }])).map(entry => entry.name), ['Wide hall (saved)'])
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

test('every built-in preset fits its dials, is rounded as Studio writes it and differs from the others', () => {
  const firsts: Record<string, string> = {
    nova: 'Init', aura: 'Night tunnel', prism: 'Soft glass', rust: 'Warm tape', orbit: 'Slow drift',
    halo: 'Slow swirl', sway: 'Slow wah', tide: 'Gentle swell', press: 'Glue', pump: 'Classic pump',
  }
  for (const item of devices) {
    const names = Object.keys(item.presets)
    // The first preset is the starting sound, so new presets only ever join at the end.
    assert.equal(names[0], firsts[item.id], item.name)
    assert.ok(names.length >= 8, `${item.name} has ${names.length} presets`)
    const seen = new Set<string>()
    for (const name of names) {
      const preset = item.presets[name]
      for (const c of item.controls) {
        const value = preset[c.key]
        if (value === undefined) continue
        validate(c, value)
        assert.equal(quantize(c, value), value, `${item.name} ${name} ${c.key} is rounded`)
      }
      if (preset.sound !== undefined) assert.ok((synths as readonly string[]).includes(preset.sound), `${name} plays a built-in synth`)
      const key = JSON.stringify([preset.sound ?? '', ...item.controls.map(c => preset[c.key] ?? null)])
      assert.ok(!seen.has(key), `${item.name} ${name} repeats another preset`)
      seen.add(key)
      // A preset applied by itself reads back under its own name.
      const values = Object.fromEntries(item.controls.map(c => [c.key, preset[c.key]]))
      assert.equal(presetOf(item, values, preset.sound), name)
    }
    if (item.groups) {
      const grouped = item.groups.flatMap(group => group.presets)
      assert.deepEqual([...grouped].sort(), [...names].sort(), `${item.name} groups hold every preset once`)
    }
  }
})

test('stepping wraps through the menu order, saved presets included, and starts at the first from Custom', () => {
  loadPresets([{ device: 'aura', name: 'Mine', values: hall }])
  const names = presetNames(aura)
  assert.deepEqual(names.slice(0, 2), ['Night tunnel', 'Small room'])
  assert.equal(names.at(-1), 'Mine')
  assert.equal(stepPreset(aura, undefined, 1), 'Night tunnel')
  assert.equal(stepPreset(aura, undefined, -1), 'Mine')
  assert.equal(stepPreset(aura, 'Mine', 1), 'Night tunnel')
  assert.equal(stepPreset(aura, 'Night tunnel', -1), 'Mine')
  assert.equal(stepPreset(aura, 'Small room', 1), 'Wide hall')
  // Nova steps through its menu headings in order.
  const nova = devices.find(item => item.id === 'nova')!
  assert.equal(stepPreset(nova, 'Init', 1), 'Wobble')
  assert.equal(stepPreset(nova, 'FM bass', 1), 'Hyper saw')
  // A saved twin of a built-in preset keeps its place once applied.
  loadPresets([{ device: 'aura', name: 'Twin', values: { delay: 0.13, delaytime: 0.56, room: 0.73 } }])
  const wide = { delay: 0.13, delaytime: 0.56, room: 0.73 }
  assert.equal(presetOf(aura, wide), 'Wide hall')
  assert.equal(presetOf(aura, wide, undefined, 'Twin'), 'Twin')
  assert.equal(presetOf(aura, wide, undefined, 'Night tunnel'), 'Wide hall')
  loadPresets([])
})

test('a saved preset that shares a name with a new built-in one keeps its values under a new name', () => {
  // Older versions had no Dub echo. Someone saved one, and it must survive the update.
  loadPresets([
    { device: 'aura', name: 'Dub echo', values: hall },
    { device: 'aura', name: 'Dub echo (saved)', values: { ...hall, room: 0.1 } },
    { device: 'prism', name: 'Acid squelch', values: { lpf: 500, lpq: 4, hpf: 30 } },
  ])
  assert.deepEqual(userPresets().map(entry => entry.name), ['Dub echo (saved 2)', 'Dub echo (saved)', 'Acid squelch (saved)'])
  assert.equal(presetsOf(aura)['Dub echo (saved 2)'].room, hall.room)
  const file = { format: 'crust-presets', version: 1, presets: [{ device: 'aura', name: 'Cathedral', values: hall }] }
  assert.deepEqual(readPresets(file).map(entry => entry.name), ['Cathedral (saved)'])
  // A long name still fits in 40 characters.
  const long = 'x'.repeat(40)
  const named = readPresets({ ...file, presets: [{ device: 'aura', name: long, values: hall }] })[0].name
  assert.equal(named, long)
  // A name typed when saving must still be free.
  assert.throws(() => savePreset(aura, 'Cathedral', hall), /already has/)
  loadPresets([])
})

test('consecutive presets on one device are one undo step, and a run back to the start leaves none', () => {
  const session = createSession(readFileSync('src/project/glass-prelude.strudel', 'utf8'))
  const source = session.project.source
  const keys = 2
  const group = 'preset:' + session.project.tracks[keys].id + ':aura'
  for (const name of ['Wide hall', 'Tape echo', 'Cathedral']) session.setControls(keys, presetChanges(aura, name), 'delay', undefined, group)
  assert.equal(presetOf(aura, { delay: 0.08, delaytime: 0.6, room: 0.92 }), 'Cathedral')
  session.undo()
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
  session.redo()
  assert.match(session.project.source, /\.delay\(0\.08\)\.delaytime\(0\.6\)\.room\(0\.92\)/)
  session.undo()

  // Another edit in between starts a new step.
  session.setControls(keys, presetChanges(aura, 'Wide hall'), 'delay', undefined, group)
  session.setControls(keys, { lpf: 900 }, 'lpf')
  session.setControls(keys, presetChanges(aura, 'Slapback'), 'delay', undefined, group)
  session.undo()
  assert.match(session.project.source, /\.delay\(0\.13\)\.delaytime\(0\.56\)\.room\(0\.73\)/)
  session.undo()
  session.undo()
  assert.equal(session.project.source, source)

  // Browsing away and back to the starting preset changes nothing, so there is nothing to undo.
  session.setControls(keys, presetChanges(aura, 'Wide hall'), 'delay', undefined, group)
  session.setControls(keys, presetChanges(aura, 'Night tunnel'), 'delay', undefined, group)
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
})
