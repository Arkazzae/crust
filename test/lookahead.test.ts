import test from 'node:test'
import assert from 'node:assert/strict'
import { createClock } from '@strudel/core'
import { createLookahead, wake } from '../src/audio/lookahead.ts'

const latency = 0.05
const step = 0.04

/** Strudel's own clock on a time that the test moves. Each window of notes is on time when it is not dropped. */
function play() {
  const lookahead = createLookahead(latency)
  const windows: { at: number, scheduled: number, dropped: boolean }[] = []
  let now = 10
  let run = () => {}
  const clock = createClock(
    () => lookahead.time(now, clock.getPhase()),
    (at, _duration, _tick, time) => { windows.push({ at, scheduled: now, dropped: at < time }) },
    step, 0.1, 0.1, wakeUp => { run = wakeUp }, () => {},
  )
  clock.start()
  return {
    windows,
    get now() { return now },
    /** Waits some seconds before the clock wakes again. */
    wait(seconds: number) {
      now += seconds
      do run()
      while (lookahead.behind(now, clock.getPhase()))
    },
    calm(seconds: number) {
      for (const until = now + seconds; now < until;) this.wait(wake)
    },
    /** How far past the present the notes are settled. */
    reach: () => clock.getPhase() + latency - now,
  }
}

/** Windows follow each other without a gap or a repeat, whatever happened to the page. */
function expectGrid(windows: { at: number }[]) {
  windows.forEach(({ at }, i) => assert.ok(Math.abs(at - windows[0].at - i * step) < 1e-3, `window ${i} at ${at}`))
}

test('stalls of 0.4 seconds lose no notes, from the second wake of the clock on', () => {
  for (const before of [wake, 0.1, 1]) {
    const page = play()
    page.calm(before)
    for (let i = 0; i < 20; i++) {
      page.wait(0.4)
      page.calm(0.1)
    }
    expectGrid(page.windows)
    assert.deepEqual(page.windows.filter(window => window.dropped), [])
    assert.ok(page.windows.every(window => window.at + latency > window.scheduled))
  }
})

test('one stall right after another loses no notes either', () => {
  const page = play()
  page.calm(wake)
  for (let i = 0; i < 20; i++) page.wait(0.4)
  expectGrid(page.windows)
  assert.deepEqual(page.windows.filter(window => window.dropped), [])
})

test('calm playback settles notes no earlier than Strudel does, so edits are heard as soon', () => {
  const page = play()
  page.calm(25)
  assert.ok(page.reach() < 0.3, `${page.reach()}`)
  // Even then it bears a stall that Strudel's own clock does not.
  page.wait(0.22)
  assert.ok(page.windows.every(window => !window.dropped))
  // The next stall can be longer, and calm playback forgets it again.
  page.calm(0.2)
  assert.ok(page.reach() > 0.5, `${page.reach()}`)
  page.calm(35)
  assert.ok(page.reach() < 0.3, `${page.reach()}`)
  expectGrid(page.windows)
})

test('a page that stops for longer drops only what is too late and goes on in time', () => {
  const page = play()
  page.calm(1)
  const settled = page.windows.length
  const back = page.now + 3
  page.wait(3)
  page.calm(1)
  expectGrid(page.windows)
  const dropped = page.windows.filter(window => window.dropped)
  assert.ok(dropped.length > 0)
  assert.equal(page.windows.indexOf(dropped[0]), settled)
  // Everything that can still sound after the page is back does.
  assert.ok(dropped.every(window => window.at + latency < back + 0.02))
  assert.ok(page.windows.filter(window => !window.dropped).every(window => window.at + latency > window.scheduled))
})
