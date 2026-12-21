import test from 'node:test'
import assert from 'node:assert/strict'
import { agreedDelay, clickDelays, cutTake, loudest, mono, takeRoom, type Chunk } from '../src/live/voice.ts'

const rate = 48000
const ramp = (from: number, length: number) => Float32Array.from({ length }, (_, i) => (from + i) / 100000)

test('a take is cut by the audio clock, with silence where no block arrived', () => {
  // Blocks of 4 frames from frame 100, with the block at 108 missing.
  const chunks: Chunk[] = [100, 104, 112].map(frame => ({ frame, channels: [ramp(frame, 4)] }))
  const take = cutTake(chunks, 102, 12, rate, 0)
  assert.equal(take.sampleRate, rate)
  assert.equal(take.channels.length, 1)
  assert.deepEqual([...take.channels[0]], [102, 103, 104, 105, 106, 107, 0, 0, 0, 0, 112, 113].map(value => Math.fround(value ? value / 100000 : 0)))
  // Before the first block and after the last one there is silence too.
  assert.deepEqual([...cutTake(chunks, 96, 6, rate, 0).channels[0]].slice(0, 4), [0, 0, 0, 0])
  assert.equal(cutTake(chunks, 200, 8, rate, 0).channels[0].every(value => value === 0), true)
})

test('a take fades in and out, and two channels that heard the same become one', () => {
  const ones = () => new Float32Array(64).fill(1)
  const take = cutTake([{ frame: 0, channels: [ones(), ones()] }], 0, 64, rate, 8)
  assert.equal(take.channels.length, 1)
  const [channel] = take.channels
  assert.equal(channel[0], 0)
  assert.equal(channel[4], 0.5)
  assert.equal(channel[8], 1)
  assert.equal(channel[63], 0)
  assert.equal(channel[59], 0.5)
  // A stereo input stays stereo, and a block that came in mono fills both sides.
  const stereo = cutTake([{ frame: 0, channels: [ones(), new Float32Array(64)] }, { frame: 64, channels: [ones()] }], 0, 128, rate, 0)
  assert.equal(stereo.channels.length, 2)
  assert.deepEqual([stereo.channels[1][0], stereo.channels[1][64], stereo.channels[1][127]], [0, 1, 1])
  assert.equal(loudest(stereo), 1)
  assert.equal(mono(stereo)[0], 0.5)
})

// Short tones that start some frames after each click, over a little noise.
function echoes(clicks: number[], delay: number, { noise = 0.001, level = 0.3, length = rate * 4 } = {}) {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const signal = Float32Array.from({ length }, () => random() * 2 * noise)
  for (const click of clicks) {
    for (let i = 0; i < 2400; i++) {
      const envelope = Math.min(1, i / 48) * Math.exp(-i / 600)
      signal[click + delay + i] += level * envelope * Math.sin(2 * Math.PI * 1976 * i / rate)
    }
  }
  return signal
}

test('clicks heard through the speakers give the delay they agree on', () => {
  const clicks = [0, 1, 2, 3, 4, 5].map(i => Math.round((0.35 + i * 0.6) * rate))
  const delay = Math.round(0.087 * rate)
  const delays = clickDelays(echoes(clicks, delay), clicks, rate / 2)
  assert.equal(delays.length, 6)
  for (const found of delays) assert.ok(found !== undefined && found >= delay && found < delay + 48, String(found))
  const seconds = agreedDelay(delays, rate)!
  assert.ok(Math.abs(seconds - 0.087) < 0.001, String(seconds))
})

test('a measurement fails when the clicks are not heard or do not agree', () => {
  const clicks = [0, 1, 2, 3, 4, 5].map(i => Math.round((0.35 + i * 0.6) * rate))
  // Silence, and noise as loud as the clicks would be.
  assert.equal(agreedDelay(clickDelays(new Float32Array(rate * 4), clicks, rate / 2), rate), undefined)
  assert.equal(agreedDelay(clickDelays(echoes([], 0, { noise: 0.3 }), clicks, rate / 2), rate), undefined)
  // Each click comes back at another time, as when something else makes the sound.
  assert.equal(agreedDelay([100, 900, 2000, 5000, undefined, 12000], rate), undefined)
  // Two clicks lost in the room still leave four that agree.
  assert.equal(agreedDelay([4800, 4801, undefined, 4799, 9000, 4800], rate), 0.1)
})

test('a take fits the project, the sample limits and a 30 MB file', () => {
  const room = { from: 2, length: 8, cps: 104 / 240, sampleRate: 48000, channels: 1, kept: { count: 0, seconds: 0 } }
  assert.deepEqual(takeRoom(room), { bars: 6, problem: undefined })
  // At 60 BPM a bar lasts four seconds, so 90 seconds hold 22 of them.
  assert.equal(takeRoom({ ...room, from: 0, length: 64, cps: 0.25 }).bars, 22)
  // Stereo at 96 kHz in 24 bits fills 30 MB in about 54 seconds.
  assert.equal(takeRoom({ ...room, from: 0, length: 64, cps: 0.25, sampleRate: 96000, channels: 2 }).bars, 13)
  // Five minutes of samples in all.
  assert.equal(takeRoom({ ...room, kept: { count: 3, seconds: 290 } }).bars, 4)
  assert.match(takeRoom({ ...room, kept: { count: 3, seconds: 299 } }).problem!, /5 minutes of samples/)
  assert.match(takeRoom({ ...room, kept: { count: 32, seconds: 10 } }).problem!, /up to 32 samples/)
  assert.equal(takeRoom({ ...room, from: 7 }).bars, 1)
})
