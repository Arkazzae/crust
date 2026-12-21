import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport, type Engine } from '../src/audio/transport.ts'

function setup(prepare: Engine['prepare'] = async () => {}) {
  const clock = { position: 0, end: Infinity, starts: 0, stops: 0, bar: (cycle: number) => cycle }
  const project = { length: 8 }
  const errors: unknown[] = []
  const transport = createTransport({
    prepare,
    start(at) { clock.starts++; clock.position = at },
    stop() { clock.stops++ },
    position() { return clock.position },
    setEnd(cycle) { clock.end = cycle },
    setRoute(at) { clock.bar = at ?? (cycle => cycle) },
  }, error => errors.push(error), undefined, () => project.length)
  return { transport, clock, errors, project }
}

test('pause, seek and resume preserve the cue, stop rewinds', async () => {
  const { transport, clock } = setup()
  transport.seek(2)
  assert.equal(clock.starts, 0)
  await transport.toggle()
  assert.equal(clock.position, 2)
  clock.position += 0.375
  await transport.toggle()
  assert.equal(transport.position(), 2.375)
  await transport.toggle()
  assert.equal(clock.position, 2.375)
  transport.seek(6.5)
  assert.equal(clock.position, 6.5)
  assert.equal(transport.state, 'playing')
  transport.stop()
  assert.equal(transport.position(), 0)
  assert.equal(clock.starts, clock.stops)
})

test('an interrupted audio unlock cannot start playback after Stop', async () => {
  const { transport, clock } = setup()
  const pending = transport.toggle()
  transport.stop()
  await pending
  assert.equal(clock.starts, 0)
  assert.equal(transport.state, 'idle')
})

test('an audio initialization error leaves Play available for a retry', async () => {
  const { transport, errors } = setup(async () => { throw new Error('Locked') })
  await transport.toggle()
  assert.equal(errors.length, 1)
  assert.equal(transport.state, 'idle')
})

test('disabling loop on a later pass gates events at the next boundary', async () => {
  const { transport, clock } = setup()
  await transport.toggle()
  try {
    clock.position = 16.25
    assert.equal(transport.position(), 0.25)
    transport.setLoop(false)
    assert.equal(clock.end, 24)
    transport.seek(3)
    assert.equal(clock.end, 8)
    transport.setLoop(true)
    assert.equal(clock.end, Infinity)
  } finally {
    transport.stop()
  }
})

test('a range of bars repeats from its first bar, and the pass count keeps rising', async () => {
  const { transport, clock } = setup()
  transport.setRange({ from: 2, to: 4 })
  transport.seek(2)
  await transport.toggle()
  try {
    const seen = [2, 3.5, 4, 5.75, 6.25, 9.5].map(cycle => {
      clock.position = cycle
      return transport.position()
    })
    assert.deepEqual(seen, [2, 3.5, 2, 3.75, 2.25, 3.5])
    assert.equal(clock.end, Infinity)
    // The engine asks for the same bars ahead of time.
    assert.deepEqual([2, 3, 4, 5, 6, 7].map(cycle => clock.bar(cycle)), [2, 3, 2, 3, 2, 3])
  } finally {
    transport.stop()
  }
  assert.equal(transport.position(), 2, 'Stop goes back to the start of the range')
})

test('a cue before the range plays up to it, and one after it goes round the end of the project first', async () => {
  const { transport, clock } = setup()
  transport.setRange({ from: 2, to: 4 })
  try {
    transport.seek(0.5)
    await transport.toggle()
    assert.deepEqual([0.5, 1, 2, 3, 4, 5, 6].map(cycle => clock.bar(cycle)), [0.5, 1, 2, 3, 2, 3, 2])
    transport.seek(6)
    assert.deepEqual([6, 7, 8, 9, 10, 11, 12, 13].map(cycle => { clock.position = cycle; return transport.position() }),
      [6, 7, 0, 1, 2, 3, 2, 3])
  } finally {
    transport.stop()
  }
})

test('Loop off leaves the range for the end of the project, and Loop on goes back into it', async () => {
  const { transport, clock } = setup()
  transport.setRange({ from: 2, to: 4 })
  transport.seek(2)
  await transport.toggle()
  try {
    clock.position = 7.25
    assert.equal(transport.position(), 3.25)
    transport.setLoop(false)
    assert.equal(transport.position(), 3.25, 'playback goes on from the same place')
    // Bars 4 to 8 follow, so the end is 4.75 bars away.
    assert.equal(clock.end, 12)
    assert.deepEqual([8, 9, 11].map(cycle => clock.bar(cycle)), [4, 5, 7])
    clock.position = 9.5
    assert.equal(transport.position(), 5.5)
    transport.setLoop(true)
    assert.equal(clock.end, Infinity)
    assert.deepEqual([10, 11, 12, 13, 14, 15, 16].map(cycle => clock.bar(cycle) % 8), [6, 7, 0, 1, 2, 3, 2])
    // Cycles already played keep the bars they had, which places a take that is still running.
    assert.deepEqual([2, 4, 6, 8].map(cycle => transport.barAt(cycle)), [2, 2, 2, 4])
    transport.setRange(undefined)
    assert.deepEqual([10, 12, 15].map(cycle => clock.bar(cycle) % 8), [6, 0, 3])
  } finally {
    transport.stop()
  }
})

test('a range set or cleared while the loop runs keeps the bar that plays', async () => {
  const { transport, clock } = setup()
  await transport.toggle()
  try {
    clock.position = 11.5
    transport.setRange({ from: 3, to: 5 })
    assert.equal(transport.position(), 3.5)
    assert.deepEqual([12, 13, 14, 15].map(cycle => transport.barAt(cycle)), [4, 3, 4, 3])
    transport.setLoop(false)
    transport.setRange({ from: 3, to: 4 })
    assert.equal(transport.loop, true, 'choosing bars turns Loop on')
  } finally {
    transport.stop()
  }
})

test('recording starts inside the range, and seeking elsewhere is left alone', async () => {
  const { transport, clock } = setup()
  transport.setRange({ from: 2, to: 4 })
  transport.seek(6)
  assert.equal(transport.position(), 6)
  const started = transport.record()
  assert.equal(transport.position(), 2)
  assert.equal(await started, true)
  assert.equal(clock.position, 2)
  transport.stop(3)
  void transport.record()
  assert.equal(transport.position(), 3, 'a cue inside the range stays')
  transport.setLoop(false)
  transport.stop(6)
  void transport.record()
  assert.equal(transport.position(), 6, 'without the loop the range does not matter')
  transport.stop()
  assert.equal(transport.position(), 0)
})

test('a range keeps to the bars the project has', async () => {
  const { transport, clock, project } = setup()
  transport.setRange({ from: -1, to: 2 })
  assert.deepEqual(transport.range, { from: 0, to: 2 })
  transport.setRange({ from: 0, to: 8 })
  assert.equal(transport.range, undefined, 'the whole project is no range')
  transport.setRange({ from: 5, to: 7 })
  transport.setLoop(false)
  project.length = 6
  transport.fit()
  assert.deepEqual(transport.range, { from: 5, to: 6 })
  assert.equal(transport.loop, false)
  project.length = 4
  transport.fit()
  assert.equal(transport.range, undefined)
  // A project that shrinks while it plays without the loop ends at its new last bar.
  await transport.toggle()
  try {
    clock.position = 1.5
    project.length = 2
    transport.fit()
    assert.equal(clock.end, 2)
  } finally {
    transport.stop()
  }
})

test('a take of a set number of bars stops playback where it ends, until it lets go', async () => {
  const { transport, clock } = setup()
  transport.seek(2)
  assert.equal(await transport.record(5), true)
  try {
    assert.equal(clock.end, 5)
    // Turning the loop off keeps the earlier end.
    transport.setLoop(false)
    assert.equal(clock.end, 5)
    transport.setLoop(true)
    assert.equal(clock.end, 5)
    transport.unlimit()
    assert.equal(clock.end, Infinity)
    // A seek leaves the take behind.
    await transport.record(4)
    assert.equal(clock.end, 4)
    transport.seek(1)
    assert.equal(clock.end, Infinity)
  } finally {
    transport.stop()
  }
  // The take runs through its own bars, whatever the loop covers, and playback that goes on keeps to the loop again.
  transport.setRange({ from: 2, to: 3 })
  transport.seek(1)
  const started = transport.record(5)
  assert.equal(transport.position(), 1)
  await started
  assert.deepEqual([1, 2, 3, 4].map(cycle => clock.bar(cycle)), [1, 2, 3, 4])
  clock.position = 2.5
  transport.unlimit()
  assert.deepEqual([3, 4].map(cycle => clock.bar(cycle)), [2, 2])
  transport.stop()
  transport.setRange(undefined)
  // Stopping forgets the end, so plain playback runs on.
  await transport.record(3)
  transport.stop()
  await transport.toggle()
  assert.equal(clock.end, Infinity)
  transport.stop()
})
