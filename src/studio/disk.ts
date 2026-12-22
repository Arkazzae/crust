type Point = readonly [x: number, y: number]
/** Cubic curves through some points: each point after the first, with the two that bend the way to it. */
type Curve = Point[]

const center = 12
const line = (points: Point[]): Curve => points.flatMap((to, i) => {
  if (!i) return [to]
  const from = points[i - 1]
  const at = (part: number): Point => [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part]
  return [at(1 / 3), at(2 / 3), to]
})
const arc = (radius: number, degrees: number[]): Curve => degrees.flatMap((degree, i) => {
  const point = (angle: number): Point => [center + radius * Math.cos(angle), center + radius * Math.sin(angle)]
  const to = degree * Math.PI / 180
  if (!i) return [point(to)]
  const from = degrees[i - 1] * Math.PI / 180
  const reach = 4 / 3 * Math.tan((to - from) / 4)
  const [a, b] = [point(from), point(to)]
  return [
    [a[0] - (a[1] - center) * reach, a[1] + (a[0] - center) * reach],
    [b[0] + (b[1] - center) * reach, b[1] - (b[0] - center) * reach], b,
  ]
})

// A floppy disk and the round disk inside it, drawn with the same points, so each part can turn into the other: the
// case into the rim, the label into the hub and the shutter into a glint, which shows that the disk turns.
const parts: [floppy: Curve, round: Curve][] = [
  [line([[4, 4], [10, 4], [15.5, 4], [20, 8.5], [20, 14], [20, 20], [12, 20], [4, 20], [4, 12], [4, 4]]),
    arc(8.5, [-135, -100, -65, -25, 15, 45, 90, 135, 180, 225])],
  [line([[8, 20], [8, 14], [16, 14], [16, 20], [8, 20]]), arc(2.2, [135, 225, 315, 405, 495])],
  [line([[8, 8], [13, 8]]), arc(5.4, [-160, -95])],
]

/** The path of the icon between the floppy disk, at 0, and the round one, at 1. */
export function diskPath(round: number) {
  return parts.map(([from, to]) => from.map(([x, y], i) => {
    const text = [x + (to[i][0] - x) * round, y + (to[i][1] - y) * round].map(value => value.toFixed(2)).join(' ')
    return (i === 0 ? 'M' : i % 3 === 1 ? 'C' : '') + text
  }).join(' ')).join('')
}

const speed = 480
/** The last part of a turn, where the disk slows down and becomes a floppy again. */
const landing = 150
const morph = 1000 / 220

/** The turn of the disk while the project saves. It always ends upright, however short the save was. */
export function createTurn() {
  let angle = 0
  let round = 0
  let end = 0
  return {
    /** Saving goes on, or starts again before the disk has come to rest. */
    save() { end = Infinity },
    /** The project is saved. The disk finishes this turn, or the next one when too little of it is left to slow down. */
    done() {
      if (end === Infinity) end = Math.max(1, Math.ceil((angle + landing) / 360)) * 360
    },
    stop() { angle = round = end = 0 },
    /** Moves on by some milliseconds. */
    step(ms: number) {
      const left = end - angle
      const slow = left < landing
      angle = Math.min(end, angle + speed * ms / 1000 * (slow ? 0.3 + 0.7 * left / landing : 1))
      // The shape follows the way that is left, so it is a floppy again exactly when the disk stands upright.
      const target = slow ? Math.max(0, (end - angle) / landing) : 1
      round = angle === end ? 0 : slow ? Math.min(round, target) : Math.min(1, round + ms / 1000 * morph)
      if (angle === end) angle = end = 0
    },
    get angle() { return angle % 360 },
    get round() { return round * round * (3 - 2 * round) },
    get resting() { return end === 0 },
  }
}

/** How long the icon stays lit after a save when the page should not move, in milliseconds. */
const lit = 600

/**
 * The save status next to the project's name. Most saves take a few milliseconds, so the icon shows them for longer:
 * for one turn of the disk, or lit up in place when the system asks for less motion.
 */
export function mountDisk(root: HTMLElement) {
  root.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><g><path/></g><path class="slash" d="M3 3l18 18"/></svg>'
  const group = root.querySelector('g')!
  const path = group.querySelector('path')!
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const turn = createTurn()
  let saving = false
  let frame = 0
  let last = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function draw() {
    path.setAttribute('d', diskPath(turn.round))
    group.setAttribute('transform', `rotate(${turn.angle.toFixed(1)} ${center} ${center})`)
  }
  const rest = () => root.classList.remove('busy')
  function tick(now: number) {
    // A hidden tab draws no frames, so the disk goes on from where it was.
    turn.step(Math.min(50, now - last))
    last = now
    draw()
    frame = turn.resting ? 0 : requestAnimationFrame(tick)
    if (!frame) rest()
  }
  calm.addEventListener('change', () => {
    if (!calm.matches || !frame) return
    cancelAnimationFrame(frame)
    frame = 0
    turn.stop()
    draw()
    if (!saving) rest()
  })
  draw()

  return {
    save() {
      saving = true
      clearTimeout(timer)
      root.classList.add('busy')
      if (calm.matches) return
      turn.save()
      if (frame) return
      last = performance.now()
      frame = requestAnimationFrame(tick)
    },
    done() {
      if (!saving) return
      saving = false
      turn.done()
      if (!frame) timer = setTimeout(rest, lit)
    },
  }
}
