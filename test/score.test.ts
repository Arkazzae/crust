import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { alongRoute, barPattern, score, monitorMix, withTake } from '../src/audio/score.ts'
import { createRoute } from '../src/audio/route.ts'
import { velocitiesOf } from '../src/project/grid.ts'
import { readProject } from '../src/project/read.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')

test('Glass Prelude uses the mockup tempo, tracks and eight-cycle score', () => {
  const project = score(source)
  assert.equal(project.title, 'Glass Prelude')
  assert.equal(project.bpm, 104)
  assert.deepEqual(project.tracks.map(track => track.events.length), [14, 14, 128, 12, 30])
  const mix = monitorMix(project)
  const events = mix.pattern().queryArc(0, 8)
  assert.equal(events.length, 198)
  const keys = events.filter(hap => hap.value.orbit === 2)
  assert.equal(keys.length, 128)
  keys.forEach((hap, step) => {
    assert.equal(Number(hap.whole.begin), step / 16)
    assert.equal(Number(hap.duration), 1 / 16)
    assert.equal(hap.value.cutoff, 3400)
  })
})

test('parameter ranges point to the source arguments on the selected track', () => {
  const project = readProject(source)
  const track = project.tracks.find(track => track.name === 'Glass Keys')!
  const cutoff = track.controls.lpf!
  assert.equal(source.slice(cutoff.start, cutoff.end), '3400')
  const edited = source.slice(0, cutoff.start) + '1200' + source.slice(cutoff.end)
  assert.equal(edited, source.replace('.lpf(3400)', '.lpf(1200)'))
  const next = score(edited)
  assert.ok(next.tracks[2].pattern.queryArc(0, 8).every(hap => hap.value.cutoff === 1200))
  assert.deepEqual(next.tracks[2].events, score(source).tracks[2].events)
})

test('the demo reader rejects executable input and unknown or invalid controls', () => {
  for (const arg of ['.lpf(f())', '.lpf(999999)', '.lpf(300).lpf(400)', '.unknown(1)', '["lpf"](1)']) {
    assert.throws(() => readProject(source.replace('.lpf(3400)', arg)))
  }
  assert.throws(() => readProject('alert(0)'))
  assert.throws(() => readProject(source + '\nalert(0)'))
  assert.throws(() => readProject(source.replace('c4 e4', 'c4*99999 e4')))
})

test('the notes read from the step grid are the ones Strudel plays', () => {
  const rests = (count: number) => Array<string>(count).fill('~').join(' ')
  const grid = (count: number) => `stack(
    note("<[Db3 _ [g4,c4,e4] _ _ ~ a4 ${rests(count - 7)}] [${rests(count - 1)} [c5,b2]]>")
      .velocity("<[0.5 0.9 0.25 ~ ~ ~ 0 ${rests(count - 7)}] [${rests(count - 1)} .75]>").s("sine").orbit(1),
    note("<[${Array(count).fill('c4').join(' ')}] [${rests(count)}]>").s("sbd").orbit(2)
  )`
  for (const text of [source, grid(16), grid(32)]) {
    const { tracks, length } = score(text)
    for (const track of tracks) {
      assert.ok(track.grid)
      const played = track.pattern.queryArc(0, length).filter(hap => hap.hasOnset()).map(hap => ({
        start: Number(hap.whole.begin), duration: Number(hap.duration),
        note: String(hap.value.note).toLowerCase(), velocity: hap.value.velocity ?? 1,
      }))
      const order = (events: typeof played) => events.map(event => JSON.stringify(event)).sort()
      assert.deepEqual(order(track.events as typeof played), order(played))
    }
  }
})

test('monitoring does not modify the source or the original pattern', () => {
  const project = score(source)
  const mix = monitorMix(project)
  mix.channels[2].solo = true
  assert.deepEqual(mix.channels.map((_, i) => mix.audible(i)), [false, false, true, false, false])
  mix.channels[2].muted = true
  assert.equal(mix.audible(2), false)
  assert.equal(project.source, source)
  assert.equal(project.tracks[2].controls.gain?.value, 0.54)
})

test('the mix follows the transport round a range of bars without losing or doubling a note at the seam', () => {
  const notes = Array.from({ length: 4 }, (_, i) => `[c${i + 1} ~ ~ e${i + 1}]`).join(' ')
  const pattern = monitorMix(score(`stack(\nnote("<${notes}>").s("sine").orbit(1)\n)`)).pattern()
  const heard = (from: number, to: number, step: number, route?: (cycle: number) => number, origin = 0) => {
    const played = (route ? alongRoute(() => pattern, route) : pattern).early(origin)
    const found: [number, string, number][] = []
    // The scheduler asks for a small window at a time, with a float for each edge.
    for (let i = 0; from + i * step < to; i++) {
      for (const hap of played.queryArc(from + i * step, Math.min(to, from + (i + 1) * step))) {
        if (hap.hasOnset()) found.push([Number(hap.whole.begin) + origin, hap.value.note, Number(hap.duration)])
      }
    }
    return found
  }
  const route = createRoute()
  route.follow(0.5, { from: 1, to: 3 }, 4)
  assert.equal(route.straight, false)
  const step = 0.04 * 0.4333
  // From a cue halfway through bar 1, bars 2 and 3 repeat. Times keep rising and notes keep their length.
  assert.deepEqual(heard(0, 6.5, step, route.at, 0.5), [
    [0.75, 'e1', 0.25], [1, 'c2', 0.25], [1.75, 'e2', 0.25], [2, 'c3', 0.25], [2.75, 'e3', 0.25],
    [3, 'c2', 0.25], [3.75, 'e2', 0.25], [4, 'c3', 0.25], [4.75, 'e3', 0.25],
    [5, 'c2', 0.25], [5.75, 'e2', 0.25], [6, 'c3', 0.25], [6.75, 'e3', 0.25],
  ])
  // Without a range the project plays as it did.
  const whole = createRoute()
  whole.follow(0, undefined, 4)
  assert.equal(whole.straight, true)
  assert.deepEqual(heard(0, 9, step, whole.at), heard(0, 9, step))
})

test('one bar of a take sounds as it will once it is written, also while a dial turns', () => {
  const rests = (count: number) => Array(count).fill('~').join(' ')
  const text = (first: string, velocity = '') =>
    `stack(\nnote("<[${first}] [${rests(16)}]>")${velocity}.s("sawtooth").lpf(900).room(0.2).orbit(3)\n)`
  const before = score(text(rests(16))).tracks[0]
  const tokens = ['c3', '_', '[e3,g3]', ...Array(13).fill('~')]
  const values = [0.5, 1, 0.25, ...Array(13).fill(1)]
  const after = score(text(tokens.join(' '), `.velocity("<[0.5 ~ 0.25 ${rests(13)}] [${rests(16)}]>")`)).tracks[0]
  const heard = (pattern: typeof after.pattern, cycle: number) =>
    pattern.queryArc(cycle, cycle + 1).map(hap => [Number(hap.whole.begin) - cycle, Number(hap.duration), { ...hap.value }])
  const bar = barPattern(before, 0, { tokens, values })
  assert.equal(heard(after.pattern, 0).length, 3)
  assert.deepEqual(heard(bar, 0), heard(after.pattern, 0))
  // It holds one bar, so the cycle it is asked for in does not matter.
  assert.deepEqual(heard(bar, 5), heard(after.pattern, 0))
  const turned = barPattern(before, 0, { tokens, values }, { control: 'lpf', value: 400 })
  assert.deepEqual(heard(turned, 0), heard(after.pattern.lpf(400), 0))
  // The mix can differ from one cycle to the next, on the transport's own count.
  const layered = alongRoute(cycle => cycle < 5 ? before.pattern : bar, cycle => cycle % 2)
  assert.deepEqual([4, 5, 6].map(cycle => layered.queryArc(cycle, cycle + 1).filter(hap => hap.hasOnset()).length), [0, 3, 3])
  assert.equal(Number(layered.queryArc(6, 7)[0].whole.begin), 6)
})

test('a take shows the notes, lengths and velocities that the track has once they are written', () => {
  const rests = (count: number) => Array<string>(count).fill('~')
  for (const count of [16, 32]) {
    const source = (bars: string[][], velocity = '') =>
      `stack(\nnote("<${bars.map(tokens => `[${tokens.join(' ')}]`).join(' ')}>")${velocity}.s("sine").orbit(1)\n)`
    const written = [['c3', '_', ...rests(count - 2)], rests(count)]
    const track = score(source(written)).tracks[0]
    const bars = [
      { tokens: ['c3', '_', '[e3,g3]', '_', ...rests(count - 4)], values: [1, 1, 0.25, ...Array<number>(count - 3).fill(1)] },
      { tokens: [...rests(count - 1), 'a4'], values: [...Array<number>(count - 1).fill(1), 0.5] },
    ]
    const levels = `.velocity("<[1 ~ 0.25 ${rests(count - 3).join(' ')}] [${rests(count - 1).join(' ')} 0.5]>")`
    const after = score(source(bars.map(bar => bar.tokens), levels)).tracks[0]
    const shown = withTake(track, bars, new Set([2, 2 * count - 1]))
    assert.deepEqual(shown.events.map(({ taken, ...event }) => event), after.events)
    assert.deepEqual(shown.events.map(event => !!event.taken), [false, true, true, true])
    assert.deepEqual(shown.grid!.map(bar => bar.steps.map(step => step.note)), after.grid!.map(bar => bar.steps.map(step => step.note)))
    assert.deepEqual(shown.grid!.map(velocitiesOf), after.grid!.map(velocitiesOf))
    assert.deepEqual(shown.grid![0].steps.slice(0, 5).map(step => !!step.taken), [false, false, true, true, false])
    // The track itself, with its places in the source, is left alone.
    assert.deepEqual(track.grid![0].steps.map(step => step.note), written[0])
    assert.equal(track.events.length, 1)
    assert.equal(shown.pattern, track.pattern)
  }
})
