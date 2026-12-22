import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mini } from '@strudel/mini'
import { barPattern, score, stemPattern } from '../src/audio/score.ts'
import { devices, presetOf, type DeviceId } from '../src/devices/devices.ts'
import {
  inBars, isOffAt, likeBar, novaAt, novaInBars, novaLikeBar, partInBars, playsAt, silence, stretchAt, stretches,
} from '../src/devices/stretches.ts'
import { busClashes } from '../src/project/orbits.ts'
import { readProject, soundAt, SourceError, valueAt, type Parameter } from '../src/project/read.ts'
import { createSession } from '../src/session/session.ts'

const source = readFileSync('src/project/glass-prelude.strudel', 'utf8')
const keys = 2
const device = (id: DeviceId) => devices.find(item => item.id === id)!
const aura = device('aura')
const prism = device('prism')
type Session = ReturnType<typeof createSession>
const track = (session: Session) => session.project.tracks[keys]
/** Apply a preset, or Off, from one bar up to another, as the device panel does. */
function change(session: Session, id: DeviceId, from: number, to: number, name?: string, index = keys) {
  const item = device(id)
  session.setControls(index, inBars(item, session.project.tracks[index], session.project, { from, to }, name ? item.presets[name] : undefined), item.owns[0])
}
/** The value of a control in each bar, as the pattern plays it. Bars without a note are undefined. */
const played = (session: Session, key: 'delay' | 'cutoff' | 'delaytime' | 'phaserdepth', index = keys) =>
  Array.from({ length: session.project.length }, (_, bar) => (session.project.tracks[index].pattern.queryArc(bar, bar + 1)
    .find(hap => hap.hasOnset())?.value as Record<string, number> | undefined)?.[key])

test('a control reads one value for each bar and plays it there on every pass', () => {
  const project = score(source.replace('.lpf(3400)', '.lpf("<3400@4 1200@3 600>")'))
  const { lpf } = project.tracks[keys].controls
  assert.deepEqual(lpf!.bars, [3400, 3400, 3400, 3400, 1200, 1200, 1200, 600])
  assert.equal(lpf!.value, 3400)
  assert.deepEqual([0, 4, 7, 8, 15].map(bar => valueAt(lpf!, bar)), [3400, 1200, 600, 3400, 600])
  for (const bar of [0, 3, 4, 7, 12]) {
    const [hap] = project.tracks[keys].pattern.queryArc(bar, bar + 1).filter(hap => hap.hasOnset())
    assert.equal(hap.value.cutoff, valueAt(lpf!, bar), `bar ${bar + 1}`)
  }
  // Changing values leave the notes alone.
  assert.deepEqual(project.tracks[keys].events, score(source).tracks[keys].events)
  assert.deepEqual(readProject('note("c4").s("sine").penv(-12).lpf("< 900!2 .5e2 >".length)'.replace('.lpf("< 900!2 .5e2 >".length)', '.vib("<0!2 .5 4@5>")'))
    .tracks[0].controls.vib!.bars, [0, 0, 0.5, 4, 4, 4, 4, 4])
})

test('values for bars explain what they do not take', () => {
  const read = (call: string) => () => score(`note("<${Array(8).fill('[c4 ~]').join(' ')}>").s("sine")${call}`)
  const cases: [string, RegExp][] = [
    ['.lpf("1200")', /a value for each bar such as/],
    ['.lpf("<>")', /a value for each bar such as/],
    ['.lpf("<[400 800]>")', /Use a number for each bar/],
    ['.lpf("<400 ~>")', /Use a number for each bar/],
    ['.lpf("<400*2 800>")', /Use a number for each bar/],
    ['.lpf("<400@33>")', /up to 32 bars/],
    ['.lpf("<400@20 800@20>")', /up to 32 bars/],
    ['.lpf("<400 30000>")', /between 20 and 20000/],
    ['.lpf("<400@3 800@2>")', /values for 5 bars, and the project has 8/],
    ['.gain("<0.5 1>")', /needs a number/],
    ['.orbit("<1 2>")', /needs a whole number/],
    ['.lpf("<400 800>").fast(2)', /Use one number in \.lpf\(\) on a track with \.fast\(\)/],
  ]
  for (const [call, message] of cases) {
    assert.throws(read(call), (error: unknown) => error instanceof SourceError && message.test(error.message), call)
  }
  // Two values take turns through the eight bars.
  assert.equal(read('.lpf("<400 800>")')().tracks[0].controls.lpf!.bars!.length, 2)
})

test('a preset from one bar on leaves the other bars as they were', () => {
  const session = createSession(source)
  change(session, 'aura', 4, 8, 'Wide hall')
  assert.equal(session.project.source, source.replace('.delay(0.29).delaytime(0.37).room(0.49)',
    '.delay("<0.29@4 0.13@4>").delaytime("<0.37@4 0.56@4>").room("<0.49@4 0.73@4>")'))
  assert.deepEqual(stretches(aura, track(session), 8), [{ from: 0, to: 4 }, { from: 4, to: 8 }])
  assert.deepEqual(stretches(prism, track(session), 8), [{ from: 0, to: 8 }])
  assert.deepEqual(played(session, 'delay').map((value, bar) => value === undefined || value === (bar < 4 ? 0.29 : 0.13)), Array(8).fill(true))
  // The same preset again joins the two.
  change(session, 'aura', 4, 8, 'Night tunnel')
  assert.equal(session.project.source, source)
  session.undo()
  session.undo()
  assert.equal(session.project.source, source)
  assert.equal(session.canUndo, false)
})

test('a device can sound in some bars only', () => {
  const session = createSession(source)
  session.setControls(keys, { delay: null, delaytime: null, room: null })
  const without = session.project.source
  change(session, 'aura', 4, 6, 'Wide hall')
  assert.equal(session.project.source, without.replace('.postgain(0.83),',
    '.postgain(0.83)\n    .delay("<0@4 0.13@2 0@2>").delaytime(0.56).room("<0@4 0.73@2 0@2>"),'))
  assert.deepEqual([0, 4, 6].map(bar => isOffAt(aura, track(session), bar)), [true, false, true])
  // Off in its last bars removes the calls, as the power button does.
  change(session, 'aura', 4, 6)
  assert.equal(session.project.source, without)
  // Off keeps the values that make no sound on their own, so the text stays short.
  for (let i = 0; i < 3; i++) session.undo()
  assert.equal(session.project.source, source)
  change(session, 'prism', 7, 8)
  assert.match(session.project.source, /\.lpf\("<3400@7 20000>"\)\.lpq\("<2\.2@7 0>"\)\.hpf\("<90@7 10>"\)/)
  assert.ok(isOffAt(prism, track(session), 7))
})

test('bars that keep a call the track leaves out are written with what plays without it', () => {
  const session = createSession('setcpm(30)\nnote("<' + Array(8).fill('[c4 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~]').join(' ') + '>").s("sine").lpf(900).delay(0.3)')
  change(session, 'prism', 4, 8, 'Telephone', 0)
  assert.match(session.project.source, /\.lpf\("<900@4 2700@4>"\)/)
  assert.match(session.project.source, /\.lpq\("<1@4 5\.6@4>"\)\.hpf\("<10@4 650@4>"\)/)
  // An echo without a time follows the tempo: three sixteenths of a two-second bar.
  change(session, 'aura', 4, 8, 'Tiled booth', 0)
  assert.match(session.project.source, /\.delay\("<0\.3@4 0\.05@4>"\)\.delaytime\("<0\.375@4 0\.07@4>"\)|\.delaytime\("<0\.375@4 0\.07@4>"\)/)
  assert.match(session.project.source, /\.roomsize\("<2@4 0\.4@4>"\)/)
  // A preset without repeats or a size plays SuperDough's own, and the calls leave when no bar needs them.
  change(session, 'aura', 4, 8, 'Night tunnel', 0)
  assert.doesNotMatch(session.project.source, /roomsize|delayfeedback/)
})

test('every device can change its preset, and all but the synth can be off in some bars', () => {
  for (const item of devices.filter(item => item.id !== 'nova')) {
    const session = createSession(source)
    const [first, second] = Object.keys(item.presets)
    const target = item.id === 'pump' ? { duckorbit: 3 } : {}
    session.setControls(keys, { ...item.presets[first], ...target }, item.owns[0])
    change(session, item.id, 2, 5, second)
    const all = (bar: number) => Object.fromEntries(item.controls.map(c => {
      const arg = track(session).controls[c.key]
      return [c.key, arg && valueAt(arg, bar)]
    })) as Partial<Record<Parameter, number>>
    assert.deepEqual([1, 2, 4, 5].map(bar => presetOf(item, all(bar))), [first, second, second, first], item.name)
    change(session, item.id, 2, 5)
    assert.deepEqual([1, 2, 4, 5].map(bar => isOffAt(item, track(session), bar)), [false, true, true, false], item.name)
    assert.ok(Object.keys(silence(item)).length, item.name)
    change(session, item.id, 0, 2)
    change(session, item.id, 5, 8)
    assert.ok(item.owns.every(key => track(session).controls[key] === undefined), item.name)
  }
})

test('a dial moves the sound of the bar on show, and an audition plays it there only', () => {
  const session = createSession(source)
  change(session, 'aura', 4, 8, 'Wide hall')
  session.focusBar(5)
  assert.equal(session.controlAt(keys, 'delay'), 0.13)
  const drag = session.beginControl(keys, 'delay')
  assert.equal(drag.initial, 0.13)
  drag.move(0.5)
  const heard = (bar: number) => session.audibleTracks[keys].pattern.queryArc(bar, bar + 1).find(hap => hap.hasOnset())!.value.delay
  assert.deepEqual([heard(0), heard(4)], [0.29, 0.5])
  drag.finish()
  assert.match(session.project.source, /\.delay\("<0\.29@4 0\.5@4>"\)/)
  session.focusBar(0)
  assert.equal(session.controlAt(keys, 'delay'), 0.29)
  // A control the device plays at one value all along changes only here too.
  session.setControl(keys, 'delayfeedback', 0.8)
  assert.match(session.project.source, /\.delayfeedback\("<0\.8@4 0\.5@4>"\)/)
  // Another device plays the same all along, so its dial still sets the whole song.
  session.setControl(keys, 'lpf', 900)
  assert.match(session.project.source, /\.lpf\(900\)/)
  assert.deepEqual(stretchAt(aura, track(session), 8, 6), { from: 4, to: 8 })
})

test('values typed in Code keep their digits while other bars change', () => {
  const session = createSession(source.replace('.lpf(3400)', '.lpf(3400.55)'))
  change(session, 'prism', 6, 8, 'Underwater')
  assert.match(session.project.source, /\.lpf\("<3400\.55@6 670@2>"\)/)
})

test('a longer project goes on with the last sound, and a shorter one keeps what is left', () => {
  const session = createSession(source)
  change(session, 'aura', 4, 8, 'Wide hall')
  session.setLength(12)
  assert.match(session.project.source, /\.delay\("<0\.29@4 0\.13@8>"\)/)
  session.setLength(5)
  assert.match(session.project.source, /\.delay\("<0\.29@4 0\.13>"\)/)
  session.setLength(4)
  assert.match(session.project.source, /\.delay\(0\.29\)/)
  for (let i = 0; i < 4; i++) session.undo()
  assert.equal(session.project.source, source)
})

test('a recorded bar and a stem sound as the bar does in the project', () => {
  const session = createSession(source)
  change(session, 'aura', 4, 8, 'Endless hall')
  const voice = track(session)
  const steps = { tokens: ['c4', ...Array(15).fill('~')], values: Array(16).fill(1) }
  assert.deepEqual([0, 6].map(bar => barPattern(voice, bar, steps).queryArc(0, 1)[0].value.delay), [0.29, 0.1])
  // A track that shares the bus without a size of its own takes the size of each bar.
  const shared = createSession(source.replace(/\.orbit\(3\)/, '.orbit(2)'))
  const [a, b] = shared.project.tracks.filter(item => item.controls.orbit?.value === 2)
  if (a && b) {
    const index = shared.project.tracks.indexOf(a)
    change(shared, 'aura', 4, 8, 'Endless hall', index)
    const other = shared.project.tracks.indexOf(shared.project.tracks.find(item => item.id === b.id)!)
    const size = (bar: number) => stemPattern(shared.project.tracks, other).queryArc(bar, bar + 1)
      .find(hap => hap.hasOnset())?.value.roomsize
    assert.deepEqual([size(0), size(4)], [2, 8])
  }
})

test('buses clash only in bars where two tracks ask for different spaces', () => {
  const two = (first: string, second: string) => createSession(
    `stack(note("<${Array(4).fill('[c4]').join(' ')}>").s("sine")${first}, note("e4").s("sine")${second})`).project.tracks
  const turns = two('.room("<0.5@4 0@4>").roomsize(1)', '.room("<0@4 0.5@4>").roomsize(8)')
  assert.deepEqual(busClashes(turns), new Map())
  assert.deepEqual(busClashes(two('.room(0.5).roomsize(1)', '.room("<0@4 0.5@4>").roomsize(8)')), new Map([[1, ['Space sizes']]]))
})

test('the text is ordinary mini notation', () => {
  assert.deepEqual(Array.from({ length: 9 }, (_, bar) => (mini('<0.29@4 0.13@3 0>').queryArc(bar, bar + 1)[0] as unknown as { value: number }).value),
    [0.29, 0.29, 0.29, 0.29, 0.13, 0.13, 0.13, 0, 0.29])
})

const nova = device('nova')
/** Give Nova a preset from one bar up to another, as its panel does. */
function sound(session: Session, from: number, to: number, name: string, index = keys) {
  const next = novaInBars(nova, session.project.tracks[index], session.project, { from, to }, nova.presets[name], 1000)
  session.setControls(index, next.controls, undefined, next.sound)
}
/** What a note of each bar is given, by the names SuperDough reads. */
const heard = (session: Session, bar: number, index = keys) => session.project.tracks[index].pattern
  .queryArc(bar, bar + 1).find(hap => hap.hasOnset())!.value as Record<string, unknown>

test('synths take turns through the bars', () => {
  const project = score(source.replace(/(\/\/ Glass Keys[^]*?)\.s\("\w+"\)/, '$1.s("<supersaw@4 sine@3 square>")'))
  const voice = project.tracks[keys]
  assert.equal(voice.synth, 'supersaw')
  assert.deepEqual([0, 3, 4, 7, 8].map(bar => soundAt(voice, bar)), ['supersaw', 'supersaw', 'sine', 'square', 'supersaw'])
  for (const bar of [0, 4, 7, 12]) {
    assert.equal(voice.pattern.queryArc(bar, bar + 1).find(hap => hap.hasOnset())!.value.s, soundAt(voice, bar), `bar ${bar + 1}`)
  }
  assert.deepEqual(voice.events, score(source).tracks[keys].events)
  const read = (name: string, rest = '') => () => score(`note("<${Array(8).fill('[c4 ~]').join(' ')}>").s("${name}")${rest}`)
  const cases: [string, string, RegExp][] = [
    ['<sine piano>', '', /The kick and sampled instruments play the whole song/],
    ['<sbd sine>', '', /The kick and sampled instruments play the whole song/],
    ['<sine square>', '.fast(2)', /\.fast\(\)/],
    ['<sine@3 square@2>', '', /5 bars, and the project has 8/],
  ]
  for (const [name, rest, message] of cases) {
    assert.throws(read(name, rest), (error: unknown) => error instanceof SourceError && message.test(error.message), name)
  }
})

test('Nova changes its preset along the song and each bar plays that preset alone', () => {
  const names = Object.keys(nova.presets)
  for (const [i, second] of names.entries()) {
    const first = names[(i + 5) % names.length]
    const session = createSession(source)
    sound(session, 0, 8, first)
    sound(session, 3, 6, second)
    const shown = (bar: number) => presetOf(nova, novaAt(nova, track(session), bar), soundAt(track(session), bar), bar === 3 || bar === 5 ? second : first)
    assert.deepEqual([0, 2, 3, 5, 6, 7].map(shown), [first, first, second, second, first, first], `${first}, ${second}`)
    for (const [bar, name] of [[1, first], [4, second], [6, first]] as const) {
      const alone = createSession(source)
      sound(alone, 0, 8, name)
      const now = heard(session, bar)
      const then = heard(alone, bar)
      assert.equal(now.s, then.s, name)
      for (const part of nova.sections!) {
        const plays = playsAt(part, track(alone), bar)
        assert.equal(playsAt(part, track(session), bar), plays, `${name}, ${part.name}`)
        if (plays) for (const { key } of part.controls) {
          const value = (from: Session) => track(from).controls[key] && valueAt(track(from).controls[key]!, bar)
          assert.equal(value(session), value(alone), `${name}, ${key}`)
        }
      }
    }
  }
})

test('one of Nova\'s modules can play in some bars, and a change moves and leaves with its sound', () => {
  const session = createSession(source)
  const original = track(session).synth
  sound(session, 0, 8, 'Hyper saw')
  const whole = session.project.source
  const unison = nova.sections!.find(part => part.controls.some(c => c.key === 'unison'))!
  session.setControls(keys, partInBars(nova, unison, track(session), session.project, { from: 4, to: 8 }, 1000), 'unison')
  assert.deepEqual([3, 4].map(bar => playsAt(unison, track(session), bar)), [true, false])
  session.undo()
  assert.equal(session.project.source, whole)

  sound(session, 4, 8, 'Glass FM')
  assert.match(session.project.source, /\.s\("<supersaw@4 sine@4>"\)/)
  const move = (range: { from: number, to: number }, like: number) => {
    const next = novaLikeBar(nova, track(session), 8, range, like, 1000)
    session.setControls(keys, next.controls, undefined, next.sound)
  }
  move({ from: 2, to: 4 }, 4)
  assert.deepEqual(stretches(nova, track(session), 8), [{ from: 0, to: 2 }, { from: 2, to: 8 }])
  assert.match(session.project.source, /\.s\("<supersaw@2 sine@6>"\)/)
  move({ from: 2, to: 8 }, 1)
  // Nothing of the change stays behind.
  assert.equal(session.project.source, whole)
  for (let i = 0; i < 4; i++) session.undo()
  assert.equal(track(session).synth, original)
  assert.equal(session.project.source, source)
})

test('the oscillator changes in the stretch on show, and a sampled one asks for the whole song', () => {
  const session = createSession(source)
  sound(session, 4, 8, 'Glass FM')
  session.focusBar(5)
  session.setSound(keys, 'square')
  assert.equal(session.soundOf(keys), 'square')
  session.focusBar(0)
  assert.notEqual(session.soundOf(keys), 'square')
  const before = session.project.source
  for (const name of ['piano', 'sbd']) assert.throws(() => session.setSound(keys, name), /play the whole song/)
  assert.equal(session.project.source, before)
  session.setLength(12)
  assert.deepEqual([4, 11].map(bar => soundAt(track(session), bar)), ['square', 'square'])
  session.setLength(4)
  assert.equal(track(session).sounds, undefined)
})

test('a filter movement brings a cutoff to its bars, and takes it along when it moves or leaves', () => {
  const session = createSession(source.replace('.lpf(3400).lpq(2.2).hpf(90)', '.hpf(90)'))
  const start = session.project.source
  const cutoffs = () => {
    const { lpf } = track(session).controls
    return lpf && Array.from({ length: 8 }, (_, bar) => valueAt(lpf, bar))
  }
  const move = (range: { from: number, to: number }, like: number) => {
    const next = novaLikeBar(nova, track(session), 8, range, like, 1000)
    session.setControls(keys, next.controls, undefined, next.sound)
  }
  sound(session, 4, 8, 'Wobble')
  assert.deepEqual(cutoffs(), [20000, 20000, 20000, 20000, 1000, 1000, 1000, 1000])
  move({ from: 2, to: 4 }, 4)
  assert.deepEqual(cutoffs(), [20000, 20000, 1000, 1000, 1000, 1000, 1000, 1000])
  move({ from: 2, to: 7 }, 1)
  assert.deepEqual(cutoffs(), [20000, 20000, 20000, 20000, 20000, 20000, 20000, 1000])
  move({ from: 7, to: 8 }, 6)
  assert.equal(session.project.source, start)
  // A cutoff that was changed since belongs to Prism and stays.
  sound(session, 4, 8, 'Wobble')
  session.focusBar(5)
  session.setControl(keys, 'lpf', 700)
  sound(session, 4, 8, 'Glass FM')
  assert.deepEqual(cutoffs(), [20000, 20000, 20000, 20000, 700, 700, 700, 700])
})

test('a device left with no bar to sound in leaves the code', () => {
  const session = createSession(source)
  change(session, 'aura', 0, 4)
  session.setControls(keys, likeBar(aura, track(session), 8, { from: 4, to: 8 }, 3), 'delay')
  assert.equal(session.project.source, source.replace(/\n *\.delay\(0\.29\)\.delaytime\(0\.37\)\.room\(0\.49\)/, ''))
})
