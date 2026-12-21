import { sampleLimits } from '../project/samples.ts'

/**
 * Audio takes: what the input heard, cut to the bars of a take. The capture arrives in blocks, each tagged with the
 * frame of the audio clock where it starts, so a take starts on its bar however late the blocks arrived.
 */

/** One block of the capture: the frame of the audio clock where it starts, and one array per input channel. */
export type Chunk = { frame: number, channels: Float32Array[] }

/** Planar audio, as the WAV encoder takes it. */
export type Take = { sampleRate: number, channels: Float32Array[] }

/** The depth a take is kept at, which sets how long one may be. */
export const takeDepth = 24

/**
 * The frames from first up to first + length, with silence where the capture has none, faded in and out over a
 * few milliseconds so the take starts and ends without a click. Two channels that heard the same become one.
 */
export function cutTake(chunks: readonly Chunk[], first: number, length: number, sampleRate: number,
  fade = Math.round(sampleRate * 0.003)): Take {
  const count = chunks.reduce((most, chunk) => Math.max(most, Math.min(2, chunk.channels.length)), 1)
  const channels = Array.from({ length: count }, () => new Float32Array(length))
  for (const chunk of chunks) {
    const size = chunk.channels[0]?.length ?? 0
    const from = Math.max(first, chunk.frame)
    const to = Math.min(first + length, chunk.frame + size)
    if (to <= from) continue
    channels.forEach((out, i) => {
      const source = chunk.channels[Math.min(i, chunk.channels.length - 1)]
      out.set(source.subarray(from - chunk.frame, to - chunk.frame), from - first)
    })
  }
  const ramp = Math.min(fade, Math.floor(length / 2))
  for (const out of channels) {
    for (let i = 0; i < ramp; i++) {
      out[i] *= i / ramp
      out[length - 1 - i] *= i / ramp
    }
  }
  const same = count === 2 && channels[0].every((value, i) => value === channels[1][i])
  return { sampleRate, channels: same ? [channels[0]] : channels }
}

export function loudest(take: Take) {
  let peak = 0
  for (const channel of take.channels) {
    for (const value of channel) peak = Math.max(peak, Math.abs(value))
  }
  return peak
}

/** One channel: the average of all of them. */
export function mono(take: Take) {
  if (take.channels.length === 1) return take.channels[0]
  const out = new Float32Array(take.channels[0]?.length ?? 0)
  for (const channel of take.channels) channel.forEach((value, i) => { out[i] += value / take.channels.length })
  return out
}

/**
 * How many frames each click took to come back through the speakers and the input: the first frame after it that
 * reaches a third of the loudest in its window. A click whose window holds nothing well above the noise before the
 * first click has none.
 */
export function clickDelays(signal: Float32Array, clicks: readonly number[], window: number) {
  const first = clicks[0] ?? 0
  let floor = 0
  for (let i = Math.max(0, first - window); i < first; i++) floor = Math.max(floor, Math.abs(signal[i]))
  return clicks.map(click => {
    const end = Math.min(signal.length, click + window)
    let peak = 0
    for (let i = Math.max(0, click); i < end; i++) peak = Math.max(peak, Math.abs(signal[i]))
    if (peak < Math.max(0.002, floor * 4)) return undefined
    const threshold = Math.max(peak / 3, floor * 3)
    for (let i = Math.max(0, click); i < end; i++) {
      if (Math.abs(signal[i]) >= threshold) return i - click
    }
    return undefined
  })
}

/**
 * The delay the clicks agree on, in seconds: the median of those heard, when at least three of them lie within
 * 3 ms of it. Otherwise the clicks were not heard clearly enough to tell.
 */
export function agreedDelay(delays: readonly (number | undefined)[], sampleRate: number) {
  const heard = delays.filter(delay => delay !== undefined).sort((a, b) => a - b)
  if (!heard.length) return undefined
  const middle = heard[Math.floor((heard.length - 1) / 2)]
  const close = heard.filter(delay => Math.abs(delay - middle) <= sampleRate * 0.003)
  if (close.length < 3) return undefined
  return close[Math.floor((close.length - 1) / 2)] / sampleRate
}

export interface TakeRoom {
  /** The bar the take starts on, and the project's length in bars. */
  from: number
  length: number
  cps: number
  sampleRate: number
  channels: number
  /** What the project keeps already. */
  kept: { count: number, seconds: number }
}

/**
 * The most bars a take can record: up to the project's end, and within the limits of a sample once it is kept as a
 * 24-bit WAV. When not even one bar fits, the reason why.
 */
export function takeRoom({ from, length, cps, sampleRate, channels, kept }: TakeRoom) {
  if (kept.count >= sampleLimits.count) {
    return { bars: 0, problem: `A project keeps up to ${sampleLimits.count} samples. Remove a sample's tracks to record another.` }
  }
  const bytes = (sampleLimits.bytes - 64) / (sampleRate * Math.max(1, Math.min(2, channels)) * takeDepth / 8)
  const left = sampleLimits.total - kept.seconds
  const seconds = Math.min(sampleLimits.seconds, bytes, left)
  const bars = Math.max(0, Math.min(length - from, Math.floor(seconds * cps + 1e-9)))
  if (bars >= 1) return { bars, problem: undefined }
  if (left < 1 / cps) {
    return { bars, problem: `A project keeps up to ${sampleLimits.total / 60} minutes of samples, and one more bar would pass that.` }
  }
  return { bars, problem: 'One bar at this tempo lasts longer than a sample may.' }
}
