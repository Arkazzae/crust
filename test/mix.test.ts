import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { duckCurve, ducksOf, type Duck } from '../src/audio/duck.ts'
import { describeMaster, flatMaster, isFlat, readMaster } from '../src/audio/master.ts'
import { monitorMix, stemPattern } from '../src/audio/score.ts'
import { devices, presetChanges, presetOf } from '../src/devices/devices.ts'
import { readPresets } from '../src/devices/presets.ts'
import { busClashes, defaultTarget, targetText } from '../src/project/orbits.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const pump = devices.find(item => item.id === 'pump')!
const drum = 0

test('Pump writes a sidechain duck that Strudel plays, and its presets keep the target', () => {
  const session = createSession(source)
  const target = defaultTarget(session.project.tracks, drum)
  // The drum skips its own orbit and lands on the first pitched track.
  assert.equal(target, 1)
  session.setControls(drum, { duckorbit: target, duckdepth: 0.8, duckonset: 0.005, duckattack: 0.25 }, 'duckorbit')
  assert.ok(session.project.source.includes('.postgain(0.91)\n    .duckorbit(1).duckdepth(0.8).duckonset(0.005).duckattack(0.25),'))
  const hap = session.project.tracks[drum].pattern.queryArc(0, 1)[0]
  assert.equal(hap.value.duckorbit, 1)
  assert.equal(hap.value.duckdepth, 0.8)

  session.setControl(drum, 'duckorbit', 3)
  const changes = presetChanges(pump, 'Hard pump')
  assert.equal('duckorbit' in changes, false)
  session.setControls(drum, changes, 'duckdepth')
  assert.equal(session.project.tracks[drum].controls.duckorbit?.value, 3)
  assert.equal(presetOf(pump, { duckorbit: 3, duckdepth: 1, duckonset: 0.002, duckattack: 0.18 }), 'Hard pump')
  assert.equal(presetOf(pump, { duckorbit: 9, duckdepth: 1, duckonset: 0.002, duckattack: 0.18 }), 'Hard pump')
})

test('the Pump target names the tracks it lowers, and says when an orbit is empty', () => {
  const tracks = createSession(source).project.tracks
  assert.deepEqual(targetText(tracks, 1), { text: 'Sub Bass', full: 'Sub Bass, bus 1', empty: false })
  assert.deepEqual(targetText(tracks, 9), { text: 'Empty bus 9', full: 'Bus 9, no track plays on it', empty: true })
  const shared = tracks.map((track, i) => i === 3 ? { ...track, controls: { ...track.controls, orbit: tracks[1].controls.orbit } } : track)
  assert.deepEqual(targetText(shared, 1), { text: 'Sub Bass +1', full: 'Sub Bass and Cloud Pad, bus 1', empty: false })
  // A track without .orbit() plays on orbit 1.
  const bare = createSession('stack(note("c2").s("sbd"), note("c4").s("sine"))').project.tracks
  assert.equal(targetText(bare, 1).text, 'Track 1 +1')
  assert.equal(defaultTarget(bare, 0), 2)
})

test('a saved Pump preset leaves the target out', () => {
  const [saved] = readPresets([{ device: 'pump', name: 'Mine', values: { duckorbit: 4, duckdepth: 0.5, duckonset: 0.01, duckattack: 0.3 } }])
  assert.deepEqual(saved.values, { duckdepth: 0.5, duckonset: 0.01, duckattack: 0.3 })
  assert.throws(() => readPresets([{ device: 'pump', name: 'Half', values: { duckdepth: 0.5 } }]), /needs a value for every control/)
})

test('a stem keeps the dips from other tracks, silently, and drops its own dips on other orbits', () => {
  const session = createSession(source)
  session.setControls(drum, { duckorbit: 1, duckdepth: 0.8, duckonset: 0.005, duckattack: 0.25 }, 'duckorbit')
  const tracks = session.project.tracks
  const bass = stemPattern(tracks, 1).queryArc(1, 2).filter(hap => hap.hasOnset())
  const kicks = bass.filter(hap => hap.value.s === 'sbd')
  assert.equal(kicks.length, 2)
  for (const hap of kicks) {
    assert.equal(hap.value.duckorbit, 1)
    assert.equal(hap.value.gain, 0)
    assert.equal(hap.value.delay, 0)
    assert.equal(hap.value.room, 0)
  }
  assert.equal(bass.filter(hap => hap.value.s === 'sine').every(hap => hap.value.gain === 0.77), true)
  const kick = stemPattern(tracks, drum).queryArc(0, 1)
  assert.equal(kick.length, 2)
  assert.equal(kick.every(hap => hap.value.duckorbit === undefined && hap.value.duckdepth === 0.8), true)
  // Tracks nothing lowers play as they are.
  assert.equal(stemPattern(tracks, 2), tracks[2].pattern)
})

test('the bus writes .orbit(), and tracks sharing a bus with different echoes are flagged', () => {
  const session = createSession(source)
  const times = ['Echo times']
  assert.deepEqual(busClashes(session.project.tracks), new Map())
  // Glass Keys joins Cloud Pad on bus 3. Both send to the echo, at 0.37 and 0.51 seconds.
  session.setControl(2, 'orbit', 3)
  assert.ok(session.project.source.includes('.gain(0.54).pan(0.5).orbit(3)'))
  assert.deepEqual(busClashes(session.project.tracks), new Map([[3, times]]))
  session.setControl(3, 'delaytime', 0.37)
  assert.deepEqual(busClashes(session.project.tracks), new Map())
  // A track that sends nothing to the echo cannot clash.
  session.setControl(3, 'delaytime', 0.51)
  session.setControl(3, 'delay', 0)
  assert.deepEqual(busClashes(session.project.tracks), new Map())

  const bare = createSession('stack(note("c4").s("sine").delay(0.3), note("e4").s("sine").delay(0.2).delaytime(0.25))')
  assert.deepEqual(busClashes(bare.project.tracks), new Map([[1, times]]))
  bare.setControl(0, 'orbit', 2)
  assert.equal(bare.project.source, 'stack(note("c4").s("sine").delay(0.3).orbit(2), note("e4").s("sine").delay(0.2).delaytime(0.25))')
  assert.deepEqual(busClashes(bare.project.tracks), new Map())
})

test('a bus has one amount of repeats and one size, so tracks that differ are flagged', () => {
  const at = (first: string, second: string) =>
    busClashes(createSession(`stack(note("c4").s("sine")${first}, note("e4").s("sine")${second})`).project.tracks).get(1)
  // Without the call a track plays what SuperDough does on its own: half back and two seconds.
  assert.equal(at('.delay(0.3).delaytime(0.2)', '.delay(0.2).delaytime(0.2).delayfeedback(0.5)'), undefined)
  assert.deepEqual(at('.delay(0.3).delaytime(0.2)', '.delay(0.2).delaytime(0.2).delayfeedback(0.8)'), ['Echo repeats'])
  assert.equal(at('.room(0.3)', '.room(0.5).roomsize(2)'), undefined)
  assert.deepEqual(at('.room(0.3)', '.room(0.5).roomsize(6)'), ['Space sizes'])
  assert.deepEqual(at('.delay(0.3).room(0.3)', '.delay(0.2).delaytime(0.2).room(0.5).roomsize(6)'), ['Echo times', 'Space sizes'])
  // A size without a send is never heard.
  assert.equal(at('.room(0.3)', '.roomsize(6)'), undefined)
})

test('playback names the default size of a reverb, so a bus lets go of one that was undone', () => {
  const session = createSession('stack(note("c4").s("sine").room(0.4), note("e4").s("sine").room(0.2), note("g4").s("sine"))')
  const mix = monitorMix(session.project)
  const sizes = () => mix.pattern(session.audibleTracks).queryArc(0, 1).map(hap => hap.value.roomsize)
  assert.deepEqual(sizes(), [2, 2, undefined])
  // While a dial turns, the other track on the bus does not pull the size back.
  const drag = session.beginControl(0, 'roomsize', 2)
  drag.move(6)
  assert.deepEqual(sizes(), [6, undefined, undefined])
  drag.finish()
  mix.update(session.project)
  assert.deepEqual(sizes(), [6, undefined, undefined])
  // A stem of the other track keeps the size it has in the mix.
  assert.equal(stemPattern(session.project.tracks, 1).queryArc(0, 1)[0].value.roomsize, 6)
  session.undo()
  mix.update(session.project)
  assert.deepEqual(sizes(), [2, 2, undefined])
  assert.equal(session.project.source.includes('roomsize'), false)
})

test('a muted track costs no voices, still dips with Pump and keeps the size of its bus', () => {
  const session = createSession(source)
  const mix = monitorMix(session.project)
  const heard = () => mix.pattern(session.audibleTracks).queryArc(0, 2).filter(hap => hap.hasOnset()).map(hap => hap.value)
  const sounds = () => [...new Set(heard().map(value => value.s))].sort()
  assert.deepEqual(sounds(), ['sawtooth', 'sbd', 'sine', 'triangle'])
  mix.channels[2].solo = true
  assert.deepEqual(sounds(), ['triangle'])
  assert.equal(heard().every(value => value.gain === 0.54), true)

  // The drum lowers the bass. SuperDough makes a dip for a rest and builds no voice for it.
  session.setControls(drum, { duckorbit: 1, duckdepth: 0.8, duckonset: 0.005, duckattack: 0.25 }, 'duckorbit')
  mix.update(session.project)
  const dips = heard().filter(value => value.duckorbit !== undefined)
  assert.equal(dips.length, 4)
  assert.deepEqual(dips[0], { note: 'c2', s: '~', orbit: 0, duckorbit: 1, duckdepth: 0.8, duckonset: 0.005, duckattack: 0.25 })
  assert.deepEqual(sounds(), ['triangle', '~'])
  mix.reset()
  assert.deepEqual(sounds(), ['sawtooth', 'sbd', 'sine', 'triangle'])

  const shared = monitorMix(createSession('stack(note("c4").s("sine").room(0.4).roomsize(6), note("e4").s("square").room(0.2))').project)
  const sizes = () => shared.pattern().queryArc(0, 1).map(hap => [hap.value.s, hap.value.roomsize])
  assert.deepEqual(sizes(), [['sine', 6], ['square', undefined]])
  shared.channels[0].muted = true
  assert.deepEqual(sizes(), [['square', 6]])
  shared.channels[1].muted = true
  assert.deepEqual(sizes(), [])
})

test('the master reads back from storage value by value and describes itself', () => {
  assert.deepEqual(readMaster(undefined), flatMaster)
  assert.deepEqual(readMaster({ gain: 2, low: 3.5, mid: -20, high: 'loud', limit: 'yes' }),
    { gain: 2, low: 3.5, mid: 0, high: 0, limit: false })
  assert.equal(isFlat(flatMaster), true)
  assert.equal(isFlat({ ...flatMaster, limit: true }), false)
  assert.equal(describeMaster(flatMaster), 'Flat')
  assert.equal(describeMaster({ ...flatMaster, low: 3.5, high: -2, limit: true }), 'Low +3.5 dB, High −2 dB, limiter')
  assert.equal(describeMaster({ ...flatMaster, limit: true }), 'Limiter')
})

test('the dips of an orbit worked out ahead follow the ones SuperDough makes as it plays', () => {
  type Point = { time: number, value: number }
  const at = (points: Point[], time: number) => {
    const next = points.findIndex(point => point.time > time)
    if (next < 0) return points.at(-1)!.value
    const [a, b] = [points[next - 1], points[next]]
    return a.value * (b.value / a.value) ** ((time - a.time) / (b.time - a.time))
  }
  // SuperDough drops what is still scheduled when a dip starts and goes on from the gain it reads there.
  const played = (ducks: Duck[], time: number) => {
    let points: Point[] = [{ time: 0, value: 1 }]
    for (const duck of ducks) {
      const now = duck.time - 0.01
      if (now > time) break
      const value = at(points, now)
      points = [{ time: now, value }, { time: duck.time + duck.onset, value: Math.min(Math.max(1 - Math.sqrt(duck.depth), 0.01), value) },
        { time: duck.time + duck.onset + duck.attack, value: 1 }]
    }
    return at(points, time)
  }
  const ducks: Duck[] = [
    { time: 0.02, onset: 0.005, attack: 0.3, depth: 1 },
    // Starts while the first dip recovers, then one that starts before this one has got down.
    { time: 0.2, onset: 0.1, attack: 0.4, depth: 0.5 },
    { time: 0.25, onset: 0, attack: 0.002, depth: 0.2 },
    // Two triggers on one beat, after a rest.
    { time: 1, onset: 0.01, attack: 0.1, depth: 0.8 },
    { time: 1, onset: 0.02, attack: 0.2, depth: 0.3 },
  ]
  const curve = duckCurve(ducks)
  curve.slice(1).forEach((point, i) => assert.ok(point.time > curve[i].time))
  for (let time = 0.011; time < 1.5; time += 0.0037) {
    assert.ok(Math.abs(at(curve, time) - played(ducks, time)) < 1e-9, `at ${time.toFixed(4)} s`)
  }
  assert.ok(at(curve, 0.025) <= 0.0101)
  assert.equal(at(curve, 1.4), 1)
  // Without dials, a dip has SuperDough's own shape.
  const value = { note: 'c2', s: 'sbd', orbit: 2, duckorbit: 1 }
  assert.deepEqual(ducksOf(value, 3), [[1, { time: 3, onset: 0, attack: 0.1, depth: 1 }]])
  assert.deepEqual(ducksOf({ ...value, duckonset: 0.2, duckattack: 0, duckdepth: 0.4 }, 3), [[1, { time: 3, onset: 0.2, attack: 0.002, depth: 0.4 }]])
  // "2:3" in Code lowers two orbits. A dial with one value serves both.
  assert.deepEqual(ducksOf({ ...value, duckorbit: [2, 3], duckattack: [0.2, 0.3], duckdepth: 0.5 }, 3), [
    [2, { time: 3, onset: 0, attack: 0.2, depth: 0.5 }], [3, { time: 3, onset: 0, attack: 0.3, depth: 0.5 }],
  ])
})
