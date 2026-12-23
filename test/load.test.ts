import test from 'node:test'
import assert from 'node:assert/strict'
import { createDropouts, createEstimate, createLedger, type Blocks } from '../src/audio/load.ts'

const rate = 48000
const block = 128 / rate * 1000

/** Half a second on the audio thread as the probe sees it, for a sound card that asks for this many frames at a time. */
function blocks(load: number, frames = 512): Blocks {
  const gaps = new Array<number>(64).fill(0)
  let last: number | undefined
  let count = 0
  for (let call = 0; call * frames < rate / 2; call++) {
    const row = Math.ceil((call + 1) * frames / 128) - Math.ceil(call * frames / 128)
    for (let i = 0; i < row; i++) {
      // No call comes exactly on time, which is what evens out a clock that counts whole milliseconds.
      const jitter = call * 0.618 % 1
      const now = Math.floor(1 + jitter + call * frames / rate * 1000 + i * load * block)
      if (last !== undefined) gaps[now - last]++
      last = now
      count++
    }
  }
  return { gaps, frames: (count - 1) * 128, late: 0 }
}

test('the load is read from the time between blocks, once the browser has shown how it groups them', () => {
  // 512 frames is four blocks a call. 480 is ten milliseconds, as on Windows, and does not divide into whole blocks.
  for (const frames of [512, 480, 1024]) {
    const estimate = createEstimate(rate)
    assert.equal(estimate(blocks(0.8, frames)), undefined, 'a busy start does not show the groups yet')
    assert.ok(estimate(blocks(0.01, frames))! < 0.03)
    for (const load of [0.1, 0.3, 0.5, 0.7, 0.85]) {
      const read = estimate(blocks(load, frames))!
      assert.ok(Math.abs(read - load) < 0.05, `${frames} frames at ${load} reads ${read.toFixed(3)}`)
    }
  }
})

test('a sound card that asks for one block at a time gives no load', () => {
  const estimate = createEstimate(rate)
  for (const load of [0.01, 0.5, 0.9]) assert.equal(estimate(blocks(load, 128)), undefined)
  assert.equal(estimate({ gaps: new Array(64).fill(0), frames: 0, late: 0 }), undefined)
})

test('a dropout is a new break-up the browser counts, or an audio clock that fell behind', () => {
  const counted = createDropouts()
  // Break-ups from before the first report belong to an earlier playback.
  assert.deepEqual([[0, 3], [0, 3], [0, 5], [40, 5]].map(([late, events]) => counted(late, events)), [false, false, true, false])
  const clock = createDropouts()
  // The clocks drift apart slowly, and a computer that slept for a minute did not drop any sound.
  assert.deepEqual([100, 100.3, 121.6, 121.4, 60_121, 60_132].map(late => clock(late)), [false, false, true, false, false, true])
})

test('tracks are ranked by what their voices and buses cost over time, and name the largest part', () => {
  let now = 0
  const ledger = createLedger(() => now)
  assert.deepEqual(ledger.read(), { voices: 0, tracks: [] })
  const plain = { s: 'triangle', orbit: 1 }
  const ends = [
    ledger.enter('plain', plain), ledger.enter('plain', plain), ledger.enter('plain', plain),
    ledger.enter('wide', { s: 'supersaw', unison: 8, orbit: 2 }),
    ledger.enter('room', { s: 'triangle', orbit: 3, room: 0.4, roomsize: 2 }),
  ]
  now = 1
  const { voices, tracks } = ledger.read()
  assert.equal(voices, 5)
  assert.deepEqual(tracks.map(({ track, most }) => [track, most]), [['room', 'reverb'], ['wide', 'unison'], ['plain', 'voices']])
  assert.ok(Math.abs(tracks.reduce((sum, item) => sum + item.share, 0) - 1) < 1e-9)

  // Voices that ended cost nothing more, and the reverb rings on until its tail is over.
  for (const end of ends) end()
  now = 2
  ledger.read()
  now = 3
  assert.deepEqual(ledger.read().tracks, [{ track: 'room', share: 1, most: 'reverb' }])
  now = 9
  assert.deepEqual(ledger.read(), { voices: 0, tracks: [] })
})

test('tracks share the reverb they feed, and a voice of a closed context ends without a trace', () => {
  let now = 0
  const ledger = createLedger(() => now)
  const wet = { s: 'triangle', orbit: 1, room: 0.5 }
  const end = ledger.enter('a', wet)
  ledger.enter('b', { ...wet, orbit: 2, roomsize: 2 })
  now = 1
  assert.deepEqual(ledger.read().tracks.map(item => item.share), [0.5, 0.5])
  // The third has a reverb of its own, because Pump lowers its bus.
  ledger.enter('c', { ...wet, orbit: 3, crustOwnRoom: true })
  now = 2
  const [own, ...shared] = ledger.read().tracks
  assert.equal(own.track, 'c')
  for (const item of shared) assert.ok(item.share > 0.2 && item.share < 0.3)
  ledger.clear()
  end()
  now = 2
  assert.deepEqual(ledger.read(), { voices: 0, tracks: [] })
  ledger.enter('a', { s: 'sine' })
  now = 3
  assert.deepEqual(ledger.read(), { voices: 1, tracks: [{ track: 'a', share: 1, most: 'voices' }] })
})
