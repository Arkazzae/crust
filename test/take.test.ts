import test from 'node:test'
import assert from 'node:assert/strict'
import { placeTake, takeBar, type TakeBar } from '../src/live/take.ts'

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

test('a loop over some bars folds the take into them and leaves the others alone', () => {
  const bars = [bar({ 0: 'a3' }), bar({ 0: 'b3' }), bar({ 0: 'c3', 8: 'd3' }), bar({ 0: 'e3' })]
  // Bars 2 and 3 repeat from the second one, so cycle 3 plays bar 2 again.
  const route = (cycle: number) => cycle < 3 ? cycle : 1 + (cycle - 3) % 2
  const notes = [
    { pitch: 60, velocity: 1, start: 1.25, end: 1.3 },
    // Held over the end of the range, into the next pass.
    { pitch: 64, velocity: 1, start: 2.875, end: 3.2 },
    // The second pass, and a note a little before its first beat of bar 2 comes round a third time.
    { pitch: 62, velocity: 1, start: 3.5, end: 3.55 },
    { pitch: 65, velocity: 1, start: 4.99, end: 5.05 },
  ]
  const options = { from: 1, to: 5.25, length: 4, count: 16, route }
  const replaced = placeTake(notes, bars, { ...options, mode: 'replace' })
  assert.deepEqual(replaced.bars[0], bars[0])
  assert.deepEqual(replaced.bars[3], bars[3])
  // The third pass covered the first quarter of bar 2 and the second pass the rest of it.
  assert.deepEqual(at(replaced.bars[1].tokens), { 0: 'f4', 8: 'd4' })
  assert.deepEqual(at(replaced.bars[2].tokens), {})
  const added = placeTake(notes, bars, { ...options, mode: 'overdub' })
  assert.deepEqual(at(added.bars[1].tokens), { 0: '[b3,f4]', 4: 'c4', 8: 'd4' })
  assert.deepEqual(at(added.bars[2].tokens), { 0: 'c3', 8: 'd3', 14: 'e4', 15: '_' })
  assert.deepEqual(added.bars[3], bars[3])
  assert.equal(added.counts.cut, 1)
  assert.equal(added.recorded, 4)
})

test('an overdub plays each pass in the next one, and never again in the pass that recorded it', () => {
  const bars = [bar({ 0: 'a3' }), bar({ 0: 'c3', 1: '_', 2: '_' })]
  // Bar 2 alone repeats, from halfway through it.
  const route = (cycle: number) => cycle < 2 ? cycle : 1 + (cycle - 2) % 1
  const options = { from: 1.5, length: 2, count: 16, route, mode: 'overdub' as const }
  const notes = [
    { pitch: 60, velocity: 0.5, start: 1.76, end: 1.8 },
    // Played a little before the bar line, so it belongs to the first step of the next pass.
    { pitch: 64, velocity: 1, start: 2.98, end: 2.99 },
    { pitch: 62, velocity: 1, start: 3.13, end: 3.2 },
  ]
  const steps = (cycle: number) => at(takeBar(notes, bars, cycle, options).tokens)
  const c = { 0: 'c3', 1: '_', 2: '_' }
  assert.deepEqual(steps(1), c)
  assert.deepEqual(steps(2), { ...c, 12: 'c4' })
  assert.equal(takeBar(notes, bars, 2, options).values[12], 0.5)
  assert.deepEqual(steps(3), { ...c, 12: 'c4' }, 'the early note sounds only from the player here')
  assert.deepEqual(steps(4), { 0: '[c3,e4]', 1: '_', 2: 'd4', 12: 'c4' })
  // What the last pass played is what the end of the take writes.
  assert.deepEqual(takeBar(notes, bars, 4, options), placeTake(notes, bars, { ...options, to: 4 }).bars[1])
  // Over the whole project a bar comes round after all the others.
  const whole = { from: 0, length: 2, count: 16, mode: 'overdub' as const }
  const once = [{ pitch: 60, velocity: 1, start: 0.25, end: 0.3 }]
  assert.deepEqual([0, 1, 2].map(cycle => at(takeBar(once, bars, cycle, whole).tokens)), [{ 0: 'a3' }, c, { 0: 'a3', 4: 'c4' }])
})

test('a take that replaces plays nothing of the track, because every step it reaches is cleared', () => {
  const bars = [bar({ 0: 'a3', 8: 'b3' }, { 8: 0.5 })]
  const notes = [{ pitch: 60, velocity: 1, start: 0.25, end: 0.3 }]
  const options = { from: 0, length: 1, count: 16, mode: 'replace' as const }
  for (const cycle of [0, 1, 2]) assert.deepEqual(at(takeBar(notes, bars, cycle, options).tokens), {})
  // The step a second pass has reached is empty again, and the one after it still holds the first pass.
  const first = placeTake(notes, bars, { ...options, to: 1 })
  assert.deepEqual(at(first.bars[0].tokens), { 4: 'c4' })
  assert.deepEqual([...first.started], [4])
  assert.deepEqual(at(placeTake(notes, bars, { ...options, to: 1.25 }).bars[0].tokens), { 4: 'c4' })
  const second = placeTake(notes, bars, { ...options, to: 1.3125 })
  assert.deepEqual(at(second.bars[0].tokens), {})
  assert.deepEqual([...second.started], [])
})
