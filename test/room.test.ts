import test from 'node:test'
import assert from 'node:assert/strict'
import type { Reverb } from '@strudel/webaudio'
import { createImpulses } from '../src/audio/impulses.ts'
import { createRooms } from '../src/audio/room.ts'
import { monitorMix } from '../src/audio/score.ts'
import { roomSizes } from '../src/project/orbits.ts'
import { createSession } from '../src/session/session.ts'

/** Reverbs and buses that only keep track of what is connected, and a clock the test moves. */
function studio() {
  const made: { size: number, own: boolean, open: boolean, inputs: Set<string> }[] = []
  const timers: { run: () => void, at: number }[] = []
  let now = 0
  const rooms = createRooms((size, bus) => {
    const room = { size, own: !!bus, open: true, inputs: new Set<string>() }
    made.push(room)
    return { room, generate(next: number) { room.size = next }, disconnect() { room.open = false } } as unknown as Reverb
  }, (run, seconds) => timers.push({ run, at: now + seconds }))
  const bus = (name: string, own = false) => ({
    own, output: {} as AudioNode,
    input: {
      connect: (node: { room: { inputs: Set<string> } }) => node.room.inputs.add(name),
      disconnect: (node: { room: { inputs: Set<string> } }) => node.room.inputs.delete(name),
    } as unknown as AudioNode,
  })
  return {
    rooms, bus,
    /** The open reverbs, as their size and the buses that feed them. */
    open: () => made.filter(room => room.open).map(room => `${room.size}${room.own ? ' own' : ''}: ${[...room.inputs].sort().join(' ')}`),
    pass(seconds: number) {
      now += seconds
      for (const timer of timers.splice(0)) timer.at <= now ? timer.run() : timers.push(timer)
    },
  }
}

test('buses that ask for the same size feed one reverb, and another size gets its own', () => {
  const { rooms, bus, open } = studio()
  const [a, b, c] = ['a', 'b', 'c'].map(name => bus(name))
  for (const item of [a, b, a]) rooms.route(item, 2)
  rooms.route(c, 6)
  assert.deepEqual(open(), ['2: a b', '6: c'])
  rooms.clear()
  assert.deepEqual(open(), [])
})

test('a bus that changes its size leaves the others alone, and the last one out lets the reverb ring', () => {
  const { rooms, bus, open, pass } = studio()
  const [a, b] = ['a', 'b'].map(name => bus(name))
  rooms.route(a, 2)
  rooms.route(b, 2)
  rooms.route(b, 4)
  assert.deepEqual(open(), ['2: a', '4: b'])
  // A dial that turns moves the one reverb of its bus through every size.
  for (const size of [4.5, 5, 6]) rooms.route(b, size)
  assert.deepEqual(open(), ['2: a', '6: b'])
  rooms.route(b, 2)
  assert.deepEqual(open(), ['2: a b', '6: '])
  // Back and gone again before the first tail is over: the second one still rings out whole.
  pass(8)
  rooms.route(b, 6)
  rooms.route(b, 2)
  pass(2)
  assert.deepEqual(open(), ['2: a b', '6: '])
  pass(8)
  assert.deepEqual(open(), ['2: a b'])
})

test('a bus that Pump lowers has a reverb of its own for as long as it does', () => {
  const { rooms, bus, open, pass } = studio()
  const [a, b, c] = [bus('a'), bus('b', true), bus('c', true)]
  for (const item of [a, b, c]) rooms.route(item, 2)
  assert.deepEqual(open(), ['2: a', '2 own: b', '2 own: c'])
  b.own = false
  rooms.route(b, 2)
  a.own = true
  rooms.route(a, 2)
  assert.deepEqual(open(), ['2: b', '2 own: ', '2 own: c', '2 own: a'])
  pass(3)
  assert.deepEqual(open(), ['2: b', '2 own: c', '2 own: a'])
})

test('the mix marks each note with its track and whether Pump lowers its bus', () => {
  const session = createSession('stack(note("c2").s("sbd").orbit(1).duckorbit(3), note("c4").s("sine").orbit(2).room(0.4), note("e4").s("sine").orbit(3).room(0.4))')
  const [kick, pad, lead] = session.project.tracks
  const marks = () => monitorMix(session.project).pattern().queryArc(0, 1).map(hap => {
    const { crustTrack, crustOwnRoom } = hap.value as unknown as Record<string, unknown>
    return [crustTrack, crustOwnRoom]
  })
  assert.deepEqual(marks(), [[kick.id, false], [pad.id, false], [lead.id, true]])
  session.setControls(0, { duckorbit: null })
  assert.deepEqual(marks(), [[kick.id, false], [pad.id, false], [lead.id, false]])
})

test('the reverbs of a project are made once, and those a dial passes through are let go', async () => {
  const made: number[] = []
  const impulses = createImpulses(async size => {
    made.push(size)
    return size
  })
  await impulses.keep([2, 8])
  assert.equal(await impulses.find(8), 8)
  assert.deepEqual(made, [2, 8])
  for (let size = 3; size < 8; size += 0.5) await impulses.find(size)
  made.length = 0
  for (const size of [2, 8, 7.5, 6, 3]) await impulses.find(size)
  assert.deepEqual(made, [3])
  // Another project takes over while the first one is still being prepared.
  impulses.clear()
  made.length = 0
  await Promise.all([impulses.keep([1, 5, 9]), impulses.keep([4])])
  assert.deepEqual(made, [1, 4])
})

test('a project opens one reverb for each size its tracks play, and one for each bus Pump lowers', () => {
  const sizes = (...calls: string[]) =>
    roomSizes(createSession(`stack(${calls.map(call => `note("c4").s("sine")${call}`).join(', ')})`).project.tracks)
  assert.deepEqual(sizes('', '.roomsize(6)', '.room(0).roomsize(7)'), [])
  assert.deepEqual(sizes('.orbit(1).room(0.4)', '.orbit(2).room(0.4).roomsize(6)', '.orbit(3).room(0.4).roomsize(6)'), [2, 6])
  assert.deepEqual(sizes('.orbit(2).room(0.4)', '.orbit(2).room(0.4).roomsize(6)'), [6])
  assert.deepEqual(sizes('.room(0.4).roomsize("<3@7 5>")'), [3, 5])
  assert.deepEqual(sizes('.orbit(1).duckorbit(2)', '.orbit(2).room(0.4).roomsize(6)', '.orbit(3).room(0.4).roomsize(6)'), [6, 6])
})
