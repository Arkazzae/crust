import test from 'node:test'
import assert from 'node:assert/strict'
import {
  homeOctave, inRange, isNoteKey, keyNote, learnable, noteRange, octaves, readMessage,
} from '../src/live/input.ts'
import { addLink, linkLimit, linkValue, readLinks, type Link } from '../src/live/links.ts'
import { heardInputs } from '../src/live/access.ts'

test('MIDI messages read as notes, controllers and program changes, counting channels from 1', () => {
  assert.deepEqual(readMessage([0x90, 60, 100]), { kind: 'on', channel: 1, note: 60, velocity: 100 })
  assert.deepEqual(readMessage([0x9f, 61, 1]), { kind: 'on', channel: 16, note: 61, velocity: 1 })
  // A note-on at velocity 0 ends the note, as many keyboards send it.
  assert.deepEqual(readMessage([0x93, 60, 0]), { kind: 'off', channel: 4, note: 60 })
  assert.deepEqual(readMessage([0x80, 60, 64]), { kind: 'off', channel: 1, note: 60 })
  assert.deepEqual(readMessage([0xb1, 74, 127]), { kind: 'cc', channel: 2, control: 74, value: 127 })
  assert.deepEqual(readMessage([0xc0, 5]), { kind: 'program', channel: 1, program: 5 })
  // Clock, active sensing, aftertouch, pitch bend, stray data bytes and broken messages are ignored.
  for (const data of [[0xf8], [0xfe], [0xa0, 60, 10], [0xd0, 10], [0xe0, 0, 64], [60, 100], [0x90, 128, 1], [0xb0, 7, 200], []]) {
    assert.equal(readMessage(data), undefined, JSON.stringify(data))
  }
})

test('every MIDI input plays, or the chosen one, found again by name when its id changed', () => {
  const keys = { id: 'a', name: 'Keys' }
  const pads = { id: 'b', name: 'Pads' }
  assert.deepEqual(heardInputs([keys, pads], undefined), [keys, pads])
  assert.deepEqual(heardInputs([keys, pads], pads), [pads])
  // Plugged into another port, the same device comes back with another id.
  const moved = { id: 'c', name: 'Pads' }
  assert.deepEqual(heardInputs([keys, moved], pads), [moved])
  // Two devices of one model share a name, so only the first is heard.
  assert.deepEqual(heardInputs([moved, { id: 'd', name: 'Pads' }], pads), [moved])
  // A chosen input that is gone plays nothing, rather than every other input.
  assert.deepEqual(heardInputs([keys], pads), [])
})

test('notes outside c1 to b7, the notes a step grid holds, stay silent', () => {
  assert.deepEqual(noteRange, { low: 24, high: 107 })
  assert.deepEqual([23, 24, 107, 108, 60.5].map(inRange), [false, true, true, false, false])
  assert.deepEqual(octaves, { min: 1, max: 6 })
})

test('the computer keys lay out a piano by key position', () => {
  assert.equal(keyNote('KeyA', 4), 60)
  assert.equal(keyNote('KeyW', 4), 61)
  assert.equal(keyNote('KeyK', 4), 72)
  assert.equal(keyNote('Quote', 4), 77)
  assert.equal(keyNote('KeyZ', 4), undefined)
  assert.equal(isNoteKey('Semicolon'), true)
  assert.equal(isNoteKey('KeyX'), false)
  // Every octave the keys can start keeps every key in range.
  for (let octave = octaves.min; octave <= octaves.max; octave++) {
    for (const code of ['KeyA', 'Quote']) assert.notEqual(keyNote(code, octave), undefined, `${code} at ${octave}`)
  }
  assert.equal(homeOctave(false), 4)
  assert.equal(homeOctave(true), 2)
  assert.equal(keyNote('KeyA', homeOctave(true)), 36)
})

test('MIDI learn leaves bank select, the sustain pedal and channel mode messages alone', () => {
  assert.deepEqual([0, 1, 7, 32, 64, 74, 119, 120, 123, 127].map(learnable),
    [false, true, true, false, false, true, true, false, false, false])
})

test('one device control moves one Crust control, and links read back safely', () => {
  const cutoff: Link = { channel: 1, control: 74, track: 'keys', key: 'lpf', fallback: 3400 }
  const volume: Link = { channel: 1, control: 7, track: 'keys', key: 'gain', fallback: 0.8 }
  let links = addLink([], cutoff)
  links = addLink(links, volume)
  assert.deepEqual(links, [cutoff, volume])
  // The same knob linked again moves only the new control.
  const pad = { ...cutoff, track: 'pad' }
  assert.deepEqual(addLink(links, pad), [volume, pad])
  // The same control linked to another knob follows only the new one.
  const other = { ...cutoff, control: 71 }
  assert.deepEqual(addLink(links, other), [volume, other])

  assert.deepEqual(readLinks([
    cutoff, volume,
    { ...cutoff, channel: 0 }, { ...cutoff, channel: 17 }, { ...cutoff, control: 64 }, { ...cutoff, control: 1.5 },
    { ...cutoff, key: 'unknown' }, { ...cutoff, track: '' }, { ...cutoff, fallback: Number.NaN }, null, 'lpf',
    { ...cutoff, fallback: 1000 },
  ]), [volume, { ...cutoff, fallback: 1000 }])
  assert.deepEqual(readLinks(undefined), [])
  assert.deepEqual(readLinks({}), [])
  const many = Array.from({ length: linkLimit + 10 }, (_, i) => ({ ...cutoff, control: 1 + (i % 100), track: 't' + i }))
  assert.ok(readLinks(many).length <= linkLimit)
})

test('a controller sweeps the whole dial, on its own scale', () => {
  assert.equal(linkValue('lpf', 0), 160)
  assert.equal(linkValue('lpf', 127), 16000)
  // Cutoff is logarithmic, so the middle of the knob is the middle of the octaves.
  assert.ok(Math.abs(linkValue('lpf', 63.5) - 1600) <= 1)
  assert.equal(linkValue('gain', 0), 0)
  assert.equal(linkValue('gain', 127), 1.5)
  assert.equal(linkValue('crush', 127), 16)
})
