import test from 'node:test'
import assert from 'node:assert/strict'
import type { Pattern } from '@strudel/core'
import type { RenderOptions } from '../src/audio/render.ts'
import { barKey, recordTrack, trim } from '../src/audio/freeze.ts'
import { basisOf, freezePattern, monitorMix, sameBasis, score } from '../src/audio/score.ts'

const rate = 1000
const track = (notes: string, rest = '') => score(`// Test\nsetcpm(30)\nstack(note("${notes}").s("sine")${rest})\n`)

/** A render where every note is a click, with another one each time it echoes, 100 ms apart. */
function studio(echoes = 0) {
  const calls: { cycles: number, places: number[] }[] = []
  async function render(pattern: Pattern, { cps, cycles, tail, sampleRate, place, progress }: RenderOptions) {
    const samples = new Float32Array(Math.ceil((cycles / cps + tail) * sampleRate))
    const notes = pattern.queryArc(0, cycles).filter(hap => hap.hasOnset())
    for (const { whole, value } of notes) {
      for (let i = 0; i <= echoes; i++) {
        const at = Math.round((Number(whole.begin) / cps + i / 10) * sampleRate)
        if (at < samples.length) samples[at] += value.gain ?? 1
      }
    }
    calls.push({ cycles, places: [...new Set(notes.map(hap => Math.floor(place!(Number(hap.whole.begin)))))] })
    progress?.(1)
    return { sampleRate, channels: [samples, samples.slice()] }
  }
  return { render, calls }
}

function record(project: ReturnType<typeof score>, render: ReturnType<typeof studio>['render'], abort = new AbortController()) {
  const done: number[] = []
  const recording = recordTrack(render, freezePattern(project.tracks, project.tracks[0]), {
    cps: project.cps, length: project.length, sampleRate: rate, signal: abort.signal,
    progress: share => done.push(share), keep: channels => channels,
  })
  return { recording, done }
}

/** Where the clicks are, in milliseconds. */
const clicks = (channels?: Float32Array[]) => [...channels?.[0] ?? []].flatMap((sample, i) => Math.abs(sample) > 0.01 ? [i] : [])

test('each bar is recorded once with what rings on after it, and a bar that repeats plays the same recording', async () => {
  const { render, calls } = studio(3)
  const project = track('<[c4 ~ ~ e4] [~ ~ ~ g4] [c4 ~ ~ e4] [~ ~ ~ ~]>')
  const { recording, done } = record(project, render)
  const { at } = await recording
  assert.deepEqual(calls.map(call => call.places), [[0, 1]])
  assert.equal(done.at(-1), 1)
  // A bar lasts two seconds. The last note starts at 1.5 seconds and its echoes come before the next bar.
  assert.deepEqual(clicks(at(0)?.buffer), [0, 100, 200, 300, 1500, 1600, 1700, 1800])
  assert.deepEqual(clicks(at(1)?.buffer), [1500, 1600, 1700, 1800])
  assert.equal(at(2), at(0))
  assert.equal(at(3), undefined)
  // Playback counts on past the end of the project.
  assert.equal(at(4), at(0))
  assert.equal(at(0)?.cps, project.cps)
  // Both sides are the same, so one is kept, and it ends with the last sound.
  assert.equal(at(0)?.buffer?.length, 1)
  assert.equal(at(0)?.buffer?.[0].length, 1801)
})

test('a bar that still sounds at the end of its recording gets more time, up to a limit', async () => {
  const some = studio(40)
  const project = track('<[c4 ~ ~ ~] [e4 ~ ~ ~]>')
  const { at } = await record(project, some.render).recording
  assert.equal(clicks(at(1)?.buffer).length, 41)
  assert.ok(some.calls.length > 1)
  await assert.rejects(record(project, studio(100_000).render).recording, /rings on for too long/)
  await assert.rejects(record(track('<[c4 ~ ~ ~]>', '.delay(0.5).delayfeedback(0.98)'), some.render).recording, /rings on for too long/)
})

test('a pause inside an own sample does not end the recording', async () => {
  const project = track('<[c2 ~ ~ ~]>', '.speed(0.5)')
  const calls: number[] = []
  await recordTrack(async (_, { cps, cycles }) => {
    calls.push(cycles / cps)
    return { sampleRate: rate, channels: [new Float32Array(cycles / cps * rate)] }
  }, project.tracks[0].pattern, {
    cps: project.cps, length: 1, sampleRate: rate, sample: 5, signal: new AbortController().signal, progress() {}, keep: channels => channels,
  })
  // Five seconds at half speed, in bars of two seconds.
  assert.deepEqual(calls, [10])
})

test('a long project renders in parts, and stopping it leaves nothing', async () => {
  const pitches = ['c', 'd', 'e', 'f', 'g', 'a', 'b'].flatMap(name => [3, 4, 5].map(octave => name + octave)).slice(0, 16)
  const project = track(`<${pitches.map(pitch => `[${pitch}${' ~'.repeat(15)}]`).join(' ')}>`, '.room(0.5).roomsize(6)')
  const { render, calls } = studio()
  const { recording } = record(project, render)
  const { at } = await recording
  assert.ok(calls.length > 1)
  assert.ok(calls.every(call => call.cycles / project.cps <= 60))
  assert.deepEqual(calls.flatMap(call => call.places), pitches.map((_, i) => i))
  assert.ok(pitches.every((_, i) => at(i)?.buffer))
  const abort = new AbortController()
  const stopped = record(project, render, abort)
  abort.abort()
  await assert.rejects(stopped.recording, { name: 'AbortError' })
})

test('equal bars differ where a slow LFO moves through the song', () => {
  const same = track('<[c4 ~] [c4 ~]>').tracks[0].pattern
  assert.equal(barKey(same, 0, 2), barKey(same, 1, 2))
  const moving = track('<[c4 ~] [c4 ~]>', '.lpf(800).lprate(0.1).lpdepth(1)').tracks[0].pattern
  assert.notEqual(barKey(moving, 0, 2), barKey(moving, 1, 2))
  assert.equal(barKey(moving, 0, 2), barKey(moving, 2, 2))
})

test('a bar keeps both sides when they differ, and one that makes no sound keeps nothing', () => {
  assert.deepEqual(trim([new Float32Array([0, 0.5, 0, 0]), new Float32Array([0, 0.5, 0.25, 0])]).map(side => [...side]), [[0, 0.5, 0], [0, 0.5, 0.25]])
  assert.deepEqual(trim([new Float32Array(4), new Float32Array(4)]), [])
})

test('a frozen track has its bars ahead of its notes in the mix, and a muted one has neither', async () => {
  const project = track('<[c4 e4] [~ ~]>')
  const recording = await record(project, studio().render).recording
  const mix = monitorMix(project)
  const heard = () => mix.pattern(undefined, undefined, () => recording as never).queryArc(0, 2)
    .map(hap => [Number(hap.whole.begin), (hap.value as { crustSegment?: unknown }).crustSegment === recording.at(0)])
  assert.deepEqual(heard(), [[0, true], [0, false], [0.5, false]])
  mix.channels[0].muted = true
  assert.deepEqual(heard(), [])
})

test('a recording holds until its notes, its tempo or the space it shares change', () => {
  const calls = (lead: string, pad: string, tempo = 30) => `// Test\nsetcpm(${tempo})\nstack(\n  // Lead\n  note("c4").s("sine")${lead},\n  // Pad\n  note("c3").s("sine")${pad}\n)\n`
  const first = score(calls('.orbit(1).room(0.4)', '.orbit(1).room(0.4).roomsize(3)'))
  const basis = basisOf(first, first.tracks[0])
  const after = (source: string) => {
    const next = score(source, first)
    return sameBasis(basis, basisOf(next, next.tracks[0]))
  }
  assert.ok(after(calls('.orbit(1).room(0.4)', '.orbit(1).room(0.4).roomsize(3).gain(0.5)')))
  assert.ok(!after(calls('.orbit(1).room(0.4)', '.orbit(1).room(0.4).roomsize(5)')))
  assert.ok(!after(calls('.orbit(1).room(0.5)', '.orbit(1).room(0.4).roomsize(3)')))
  assert.ok(!after(calls('.orbit(1).room(0.4)', '.orbit(1).room(0.4).roomsize(3)', 31)))
})

test('Pump stays out of the recording and lowers its target while playing', () => {
  const { tracks } = track('c4', '.orbit(1).duckorbit(2)')
  assert.equal(freezePattern(tracks, tracks[0]).queryArc(0, 1)[0].value.duckorbit, undefined)
  assert.equal(tracks[0].pattern.queryArc(0, 1)[0].value.duckorbit, 2)
})
