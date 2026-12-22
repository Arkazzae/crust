import test from 'node:test'
import assert from 'node:assert/strict'
import { createTurn, diskPath } from '../src/studio/disk.ts'

const run = (turn: ReturnType<typeof createTurn>, ms: number) => { for (let i = 0; i < ms / 16; i++) turn.step(16) }

test('the icon has the same commands as a floppy disk, as a round disk and in between', () => {
  const commands = (round: number) => diskPath(round).replace(/[-\d. ]+/g, ' ')
  assert.equal(commands(0.4), commands(0))
  assert.equal(commands(1), commands(0))
  assert.doesNotMatch(diskPath(0.5), /NaN/)
  assert.match(diskPath(0), /^M4\.00 4\.00 C6\.00 4\.00/)
  // The round disk's rim is a circle: every point on it is 8.5 from the center.
  const rim = diskPath(1).split('M')[1].match(/-?[\d.]+/g)!.map(Number)
  for (let i = 0; i < rim.length; i += 6) assert.ok(Math.abs(Math.hypot(rim[i] - 12, rim[i + 1] - 12) - 8.5) < 0.02)
})

test('a short save makes one whole turn and ends as an upright floppy', () => {
  const turn = createTurn()
  turn.save()
  turn.done()
  let most = 0
  let last = 0
  let ms = 0
  for (; !turn.resting && ms < 5000; ms += 16) {
    turn.step(16)
    most = Math.max(most, turn.round)
    if (!turn.resting) assert.ok(turn.angle > last)
    last = turn.angle
  }
  assert.ok(most > 0.99)
  assert.ok(ms > 600 && ms < 1300, `${ms}`)
  assert.equal(turn.angle, 0)
  assert.equal(turn.round, 0)
})

test('the disk keeps turning while saving goes on, and a new save during the landing carries on', () => {
  const turn = createTurn()
  turn.save()
  run(turn, 3000)
  assert.equal(turn.resting, false)
  assert.equal(turn.round, 1)
  turn.done()
  while (turn.round > 0.5) turn.step(16)
  const before = turn.round
  turn.save()
  turn.step(16)
  // The shape goes on from where it was, without a jump.
  assert.ok(Math.abs(turn.round - before) < 0.2)
  run(turn, 500)
  assert.equal(turn.round, 1)
  turn.done()
  run(turn, 2000)
  assert.equal(turn.resting, true)
  // Without a save, a project that is saved moves nothing.
  turn.done()
  assert.equal(turn.resting, true)
})
