import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { score } from '../src/audio/score.ts'
import { encodeFlac } from '../src/export/flac.ts'
import { encodeMidi } from '../src/export/midi.ts'
import { channels, midiTracks } from '../src/export/notes.ts'
import { muxOpus, oggCrc, opusHead } from '../src/export/ogg.ts'
import { encodeWav, normalize, peak, quantize, type Audio } from '../src/export/wav.ts'
import { decodeFlac } from './flac-decode.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')

function signal(length: number, count: number, seed = 1): Audio {
  let state = seed
  const noise = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1
  return {
    sampleRate: 48000,
    channels: Array.from({ length: count }, (_, c) => Float32Array.from({ length }, (_, i) =>
      0.6 * Math.sin(i * (0.031 + c * 0.007)) + 0.05 * noise() + (i > length / 2 ? 0.3 : 0))),
  }
}

test('WAV headers describe the samples at each depth', () => {
  const audio = signal(1000, 2)
  for (const depth of [16, 24, 32] as const) {
    const wav = encodeWav(audio, depth)
    const view = new DataView(wav.buffer)
    const text = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4))
    assert.equal(text(0), 'RIFF')
    assert.equal(view.getUint32(4, true), wav.length - 8)
    assert.equal(text(8), 'WAVE')
    assert.equal(view.getUint16(20, true), depth === 32 ? 3 : 1)
    assert.equal(view.getUint16(22, true), 2)
    assert.equal(view.getUint32(24, true), 48000)
    assert.equal(view.getUint16(34, true), depth)
    const data = wav.length - 1000 * 2 * depth / 8
    assert.equal(text(data - 8), 'data')
    assert.equal(view.getUint32(data - 4, true), 1000 * 2 * depth / 8)
    if (depth === 16) assert.equal(view.getInt16(data + 2, true), quantize(audio.channels[1], 16)[0])
    if (depth === 32) assert.equal(view.getFloat32(data + 8 * 5, true), audio.channels[0][5])
  }
})

test('quantizing clips at full scale and normalizing keeps silence', () => {
  assert.deepEqual([...quantize(Float32Array.of(-2, -1, 0, 0.5, 1, 2, NaN), 16)], [-32768, -32768, 0, 16384, 32767, 32767, 0])
  const quiet = { sampleRate: 44100, channels: [Float32Array.of(0, 0.25, -0.5)] }
  assert.ok(Math.abs(peak(normalize(quiet)) - 10 ** (-1 / 20)) < 1e-6)
  const silent = { sampleRate: 44100, channels: [new Float32Array(4)] }
  assert.equal(normalize(silent), silent)
})

test('FLAC decodes to the same samples', () => {
  const cases: [Audio, 16 | 24][] = [
    [signal(10_000, 2), 16],
    [signal(10_000, 2, 7), 24],
    [signal(4096 * 2 + 17, 1), 16],
    [{ sampleRate: 44100, channels: [new Float32Array(5000), new Float32Array(5000)] }, 16],
    [{ sampleRate: 44100, channels: [Float32Array.from({ length: 300 }, (_, i) => i % 2 ? 1 : -1)] }, 24],
    [{ sampleRate: 44100, channels: [Float32Array.of(0.5)] }, 16],
  ]
  for (const [audio, depth] of cases) {
    const flac = encodeFlac(audio, depth)
    const decoded = decodeFlac(flac)
    assert.equal(decoded.sampleRate, audio.sampleRate)
    assert.equal(decoded.depth, depth)
    assert.equal(decoded.total, audio.channels[0].length)
    decoded.channels.forEach((channel, i) => assert.deepEqual(channel, [...quantize(audio.channels[i], depth)]))
  }
})

test('FLAC compresses a tone well below 16-bit PCM', () => {
  const audio = signal(48000, 2)
  assert.ok(encodeFlac(audio, 16).length < encodeWav(audio, 16).length * 0.8)
})

test('MIDI files hold a tempo track and one track per Crust track', () => {
  const midi = encodeMidi('Song', 120, [
    { name: 'Keys', channel: 0, notes: [{ start: 0, duration: 1, pitch: 60, velocity: 100 }, { start: 1, duration: 0.5, pitch: 60, velocity: 300 }] },
    { name: 'Kick', channel: 9, notes: [] },
  ])
  const text = (at: number) => String.fromCharCode(...midi.subarray(at, at + 4))
  assert.equal(text(0), 'MThd')
  assert.deepEqual([...midi.subarray(8, 14)], [0, 1, 0, 3, 1, 0xe0])
  let at = 14
  const tracks: number[][] = []
  while (at < midi.length) {
    assert.equal(text(at), 'MTrk')
    const size = new DataView(midi.buffer).getUint32(at + 4)
    tracks.push([...midi.subarray(at + 8, at + 8 + size)])
    at += 8 + size
  }
  assert.equal(tracks.length, 3)
  const tempo = tracks[0].findIndex((b, i) => b === 0xff && tracks[0][i + 1] === 0x51)
  assert.deepEqual(tracks[0].slice(tempo + 3, tempo + 6), [0x07, 0xa1, 0x20])
  const keys = tracks[1]
  const name = [...new TextEncoder().encode('Keys')]
  assert.deepEqual(keys.slice(0, 4 + name.length), [0, 0xff, 3, 4, ...name])
  // On at 0, off at 480 before the next on at 480, then off at 720. Velocity is clamped.
  assert.deepEqual(keys.slice(4 + name.length), [
    0, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0, 0x90, 60, 127, 0x81, 0x70, 0x80, 60, 0, 0, 0xff, 0x2f, 0,
  ])
})

test('MIDI export follows playback over every loop', () => {
  const project = score(source)
  const tracks = midiTracks(project, 16)
  assert.equal(tracks.length, project.tracks.length)
  tracks.forEach((track, i) => {
    const events = project.tracks[i].events
    assert.equal(track.name, project.tracks[i].name)
    assert.equal(track.notes.length, events.length * 2)
    assert.equal(track.notes[0].start, events[0].start * 4)
    assert.equal(track.notes[events.length].start, (events[0].start + 8) * 4)
  })
  assert.deepEqual(channels(['triangle', 'sbd', 'sine', 'sine', 'sine', 'sine', 'sine', 'sine', 'sine', 'sine', 'sine']),
    [0, 9, 1, 2, 3, 4, 5, 6, 7, 8, 10])
})

test('Ogg pages carry Opus headers, valid checksums and the trimmed length', () => {
  const packets = Array.from({ length: 300 }, (_, i) => ({ data: new Uint8Array(i === 5 ? 255 : 40).fill(i), samples: 960 }))
  const ogg = muxOpus(opusHead(2, 312, 48000), packets, 300 * 960 - 500)
  const pages: { flags: number, granule: number, segments: number[], body: Uint8Array }[] = []
  for (let at = 0; at < ogg.length;) {
    assert.equal(String.fromCharCode(...ogg.subarray(at, at + 4)), 'OggS')
    const view = new DataView(ogg.buffer, at)
    const count = ogg[at + 26]
    const segments = [...ogg.subarray(at + 27, at + 27 + count)]
    const size = 27 + count + segments.reduce((a, b) => a + b, 0)
    const copy = ogg.slice(at, at + size)
    copy.fill(0, 22, 26)
    assert.equal(view.getUint32(22, true), oggCrc(copy))
    assert.equal(view.getUint32(18, true), pages.length)
    pages.push({ flags: ogg[at + 5], granule: view.getUint32(6, true), segments, body: ogg.subarray(at + 27 + count, at + size) })
    at += size
  }
  assert.equal(new TextDecoder().decode(pages[0].body.subarray(0, 8)), 'OpusHead')
  assert.equal(pages[0].flags, 2)
  assert.equal(new TextDecoder().decode(pages[1].body.subarray(0, 8)), 'OpusTags')
  assert.equal(pages.at(-1)!.flags, 4)
  assert.equal(pages.at(-1)!.granule, 312 + 300 * 960 - 500)
  assert.ok(pages.length > 3)
  // A 255-byte packet needs a closing zero-length segment.
  assert.deepEqual(pages[2].segments.slice(5, 7), [255, 0])
  for (const page of pages.slice(2, -1)) assert.ok(page.segments.length <= 255)
})
