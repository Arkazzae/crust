import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport, type Engine } from '../src/audio/transport.ts'

function setup(prepare: Engine['prepare'] = async () => {}) {
  const clock = { position: 0, end: Infinity, starts: 0, stops: 0 }
  const errors: unknown[] = []
  const transport = createTransport({
    prepare,
    start(at) { clock.starts++; clock.position = at },
    stop() { clock.stops++ },
    position() { return clock.position },
    setEnd(cycle) { clock.end = cycle },
  }, error => errors.push(error))
  return { transport, clock, errors }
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
