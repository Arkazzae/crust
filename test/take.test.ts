import test from 'node:test'
import assert from 'node:assert/strict'
import { placeTake, type TakeBar } from '../src/live/take.ts'

const rests = () => Array<string>(16).fill('~')
const ones = () => Array<number>(16).fill(1)
function bar(notes: Record<number, string> = {}, values: Record<number, number> = {}): TakeBar {
  const tokens = rests()
  const levels = ones()
  for (const [step, token] of Object.entries(notes)) tokens[Number(step)] = token
  for (const [step, value] of Object.entries(values)) levels[Number(step)] = value
  return { tokens, values: levels }
}
const at = (tokens: readonly string[]) => Object.fromEntries(tokens.flatMap((token, i) => token === '~' ? [] : [[i, token]]))

test('replace clears the steps the playhead passed and keeps each note on its nearest step, with its length', () => {
  const bars = [bar({ 0: 'c4', 1: '_', 8: 'g4' }), bar({ 4: 'a3' })]
  const take = placeTake([
    // A sixteenth is 0.0625 of a bar. This one starts a little late and lasts about three steps.
    { pitch: 64, velocity: 0.71, start: 0.26, end: 0.44 },
  ], bars, { from: 0, to: 1, length: 2, count: 16, mode: 'replace' })
  assert.deepEqual(at(take.bars[0].tokens), { 4: 'e4', 5: '_', 6: '_' })
  assert.equal(take.bars[0].values[4], 0.71)
  // The second bar was never reached.
  assert.deepEqual(take.bars[1], bars[1])
  assert.equal(take.recorded, 1)
  assert.equal(take.changed, true)
})

test('overdub keeps the notes there, and a note on the same step joins them as a chord', () => {
  const bars = [bar({ 0: 'c4', 8: 'g4' }, { 0: 0.5, 8: 0.3333 })]
  const take = placeTake([{ pitch: 64, velocity: 1, start: 0.01, end: 0.06 }], bars,
    { from: 0, to: 1, length: 1, count: 16, mode: 'overdub' })
  assert.deepEqual(at(take.bars[0].tokens), { 0: '[c4,e4]', 8: 'g4' })
  // The chord plays at its loudest tone. The note the take left alone keeps its exact level.
  assert.equal(take.bars[0].values[0], 1)
  assert.equal(take.bars[0].values[8], 0.3333)
})

test('looping in replace keeps the last pass over each step', () => {
  const bars = [bar(), bar()]
  const take = placeTake([
    { pitch: 60, velocity: 1, start: 0.5, end: 0.6 },
    // The second pass plays bar 1 again, later in it, and stops halfway through bar 2.
    { pitch: 62, velocity: 1, start: 2.75, end: 2.8 },
    { pitch: 65, velocity: 1, start: 3.25, end: 3.3 },
  ], bars, { from: 0, to: 3.5, length: 2, count: 16, mode: 'replace' })
  assert.deepEqual(at(take.bars[0].tokens), { 12: 'd4' })
  assert.deepEqual(at(take.bars[1].tokens), { 4: 'f4' })
  assert.equal(take.recorded, 2)
})

test('a take from the middle of a bar replaces only the steps after it', () => {
  const bars = [bar({ 2: 'a3', 12: 'b3' })]
  const take = placeTake([], bars, { from: 0.5, to: 1, length: 1, count: 16, mode: 'replace' })
  assert.deepEqual(at(take.bars[0].tokens), { 2: 'a3' })
})

test('a note just before the take lands on its first step, and the count-in is left out', () => {
  const take = placeTake([
    { pitch: 60, velocity: 1, start: 0.985, end: 1.05 },
    { pitch: 72, velocity: 1, start: 0.6, end: 0.7 },
  ], [bar(), bar()], { from: 1, to: 2, length: 2, count: 16, mode: 'overdub' })
  assert.deepEqual(at(take.bars[0].tokens), {})
  assert.equal(at(take.bars[1].tokens)[0], 'c4')
  assert.equal(take.recorded, 1)
})

test('a note held over the end of the loop stops at the bar line, and the summary says so', () => {
  const take = placeTake([{ pitch: 67, velocity: 1, start: 1.9, end: 2.3 }], [bar(), bar()],
    { from: 0, to: 3, length: 2, count: 16, mode: 'overdub' })
  assert.deepEqual(at(take.bars[1].tokens), { 14: 'g4', 15: '_' })
  assert.equal(take.counts.cut, 1)
})

test('a 32-step track keeps thirty-second notes, and a take with nothing new changes nothing', () => {
  const bars = [{ tokens: Array<string>(32).fill('~'), values: Array<number>(32).fill(1) }]
  const take = placeTake([{ pitch: 60, velocity: 1, start: 3 / 32, end: 4 / 32 }], bars,
    { from: 0, to: 1, length: 1, count: 32, mode: 'overdub' })
  assert.equal(take.bars[0].tokens[3], 'c4')
  const nothing = placeTake([], [bar({ 0: 'c4' }, { 0: 0.4567 })], { from: 0, to: 1, length: 1, count: 16, mode: 'overdub' })
  assert.equal(nothing.changed, false)
})
