import type { Hap } from '@strudel/core'
import { getSuperdoughAudioController } from '@strudel/webaudio'

/**
 * SuperDough lowers only an orbit that has already played, and it clears its orbits on every Stop.
 * Open the target first, so the first beat dips too, even when the trigger plays before its target.
 */
export function openDuckTarget(value: Hap['value']) {
  if (value.duckorbit === undefined) return
  const controller = getSuperdoughAudioController()
  for (const orbit of [value.duckorbit].flat()) controller.getOrbit(orbit)
}

/** One dip of an orbit, in seconds. */
export type Duck = { time: number, onset: number, attack: number, depth: number }

/** SuperDough reads the gain this long before a trigger and starts the dip there. */
const early = 0.01

/** The dips a trigger asks for at a time, by orbit, with SuperDough's defaults. "2:3" lowers two orbits, each with its own shape. */
export function ducksOf(value: Record<string, unknown>, time: number): [orbit: number, duck: Duck][] {
  const pick = (list: unknown, index: number, fallback: number): number => {
    const values = [list ?? fallback].flat() as number[]
    return values[index] ?? values[0]
  }
  return ([value.duckorbit].flat() as number[]).map((orbit, i) => [orbit, {
    time, onset: pick(value.duckonset, i, 0), attack: Math.max(pick(value.duckattack, i, 0.1), 0.002), depth: pick(value.duckdepth, i, 1),
  }])
}

/**
 * The gain of one orbit through all of its dips, as exponential ramps from point to point. SuperDough works each dip
 * out as it plays, from the gain at that moment. This gives the same curve ahead of time: a dip that starts before the
 * last one has recovered cuts it short where it has got to. Dips come in the order they play.
 */
export function duckCurve(ducks: readonly Duck[]) {
  const points = [{ time: 0, value: 1 }]
  for (const { time, onset, attack, depth } of ducks) {
    const start = Math.max(points[0].time, time - early)
    let after: { time: number, value: number } | undefined
    while (points.length > 1 && points.at(-1)!.time >= start) after = points.pop()
    const from = points.at(-1)!
    const value = after ? from.value * (after.value / from.value) ** ((start - from.time) / (after.time - from.time)) : from.value
    if (start > from.time) points.push({ time: start, value })
    points.push({ time: time + onset, value: Math.min(Math.max(1 - Math.sqrt(depth), 0.01), value) })
    points.push({ time: time + onset + attack, value: 1 })
  }
  return points
}
