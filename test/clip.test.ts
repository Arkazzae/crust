import test from 'node:test'
import assert from 'node:assert/strict'
import { noteBoxes } from '../src/studio/clip.ts'

const note = (start: number, duration: number, name: string) => ({ start, duration, note: name })

test('a note is drawn as long as it plays, with a gap before the next one', () => {
  // 32 steps in a bar of 52 pixels, as in 24 bars on a 1440 pixel screen.
  const step = 1 / 32
  const run = Array.from({ length: 16 }, (_, i) => note(i * 2 * step, 2 * step, i % 2 ? 'e4' : 'c4'))
  const boxes = noteBoxes(run, 52 * 24, 32, 24)
  boxes.forEach((box, i) => {
    const length = run[i].duration * 52
    assert.ok(box.width < length && box.width >= length * 0.7, `note ${i} is ${box.width} of ${length}`)
    const next = boxes[i + 1]
    if (next) assert.ok(box.x + box.width < next.x, `note ${i} runs into the next`)
  })
  // Longer notes lose no more than a pixel.
  const [long] = noteBoxes([note(0, 0.5, 'c4')], 800, 40, 8)
  assert.equal(long.width, 49)
})

test('chord tones are separate lines and every pitch stays inside the lane', () => {
  for (const height of [18, 32, 90]) {
    const chord = noteBoxes(['c3', 'e3', 'g3', 'c5'].map(name => note(0, 1, name)), 400, height, 4)
    const tops = chord.map(box => box.y)
    assert.deepEqual(tops, [...tops].sort((a, b) => b - a))
    for (const box of chord) assert.ok(box.y >= 0 && box.y + box.height <= height, `${box.y} in ${height}`)
  }
  // Thirds stay apart at the height a row has with five tracks.
  const third = noteBoxes([note(0, 1, 'c4'), note(0, 1, 'e4')], 400, 60, 4)
  assert.ok(third[1].y + third[1].height < third[0].y)
  assert.deepEqual(noteBoxes([], 400, 60, 4), [])
})
