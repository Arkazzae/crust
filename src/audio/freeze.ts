import { Pattern, type Hap } from '@strudel/core'
import type { Audio } from '../export/wav.ts'
import { drumNote } from '../project/samples.ts'
import { keyMidi } from '../project/sounds.ts'
import type { RenderOptions } from './render.ts'

/** The notes of one bar as they sound, with everything that rings on after it. A bar can turn out silent. */
export type Segment<T = AudioBuffer> = { cps: number, buffer?: T }
/** A frozen track. A bar it has no recording of plays its notes. */
export type Recording<T = AudioBuffer> = { at(cycle: number): Segment<T> | undefined }

export type RecordOptions<T> = {
  cps: number
  /** Bars in the project. */
  length: number
  sampleRate: number
  /** How long the track's own sample lasts, in seconds. It can hold a pause that would pass for its end. */
  sample?: number
  signal: AbortSignal
  progress(done: number): void
  /** Store one bar. A sound that is the same on both sides comes as one channel. */
  keep(channels: Float32Array[]): T
}

// Seconds rendered at once. The render holds all of them in memory.
const batch = 60
// A track that rings longer than this after a bar stays live.
const longest = 30
// A bar is over once it stays below about −60 dB for this long, in seconds. Below −90 dB its end is cut off.
const pause = 0.25
const quiet = 0.001
const silent = 0.00003
// SuperDough takes the phase of these from the note's place in the song, so equal bars can sound different.
const sweeping = ['lprate', 'bprate', 'tremolo']

const round = (value: unknown) => Math.round(Number(value) * 1e6) / 1e6
const starts = (pattern: Pattern, cycle: number) => pattern.queryArc(cycle, cycle + 1).filter(hap => hap.hasOnset())
const record = (value: object) => value as Record<string, unknown>

/** Bars with the same key sound the same. Nothing for a bar without notes. */
export function barKey(pattern: Pattern, cycle: number, length: number) {
  const notes = starts(pattern, cycle)
  if (!notes.length) return
  const place = notes.some(({ value }) => sweeping.some(key => record(value)[key] !== undefined)) ? cycle % length : 0
  return JSON.stringify([place, ...notes.map(({ whole, duration, value }) => [round(whole.begin) - cycle, round(duration), value])])
}

/** How long a note rings on after the bar, in seconds. For a sampled instrument only the render shows it. */
function ringing({ whole, duration, value }: Hap, cycle: number, cps: number, sample: number) {
  const { release = 0, room = 0, roomsize = 2, delay = 0, delaytime = 3 / 16 / cps, delayfeedback = 0.5 } = value
  const { speed = 1, begin = 0, end = 1 } = value
  const pitch = 2 ** (((keyMidi(value.note) ?? drumNote) - drumNote) / 12)
  const lasts = Math.max(Number(duration) / cps, sample * (end - begin) / speed / pitch)
  const repeats = delayfeedback > 0 ? Math.log(silent * 10) / Math.log(delayfeedback) : 1
  return (Number(whole.begin) - cycle - 1) / cps + lasts + release +
    Math.max(room > 0 ? roomsize * 1.5 : 0, delay > 0 ? delaytime * (repeats + 1) : 0)
}

/** These bars of a pattern one after another, each with empty cycles behind it to ring out in. */
export function spaced(pattern: Pattern, bars: readonly number[], step: number) {
  return new Pattern(state => {
    const cycle = Math.floor(Number(state.span.begin))
    const bar = cycle % step ? undefined : bars[cycle / step]
    return bar === undefined ? [] : pattern.late(cycle - bar).query(state)
  }).splitQueries()
}

function peak(channels: readonly Float32Array[]) {
  let most = 0
  for (const samples of channels) for (const sample of samples) most = Math.max(most, Math.abs(sample))
  return most
}

/** Copy a bar out of a render, without the silence at its end and without a second side that equals the first. */
export function trim(channels: readonly Float32Array[]) {
  let end = 0
  for (const samples of channels) {
    let last = samples.length
    while (last > end && Math.abs(samples[last - 1]) < silent) last--
    end = last
  }
  const [left, right] = channels
  const mono = !right || left.every((sample, i) => sample === right[i])
  return end ? (mono ? [left] : [left, right]).map(samples => samples.slice(0, end)) : []
}

/**
 * Render every bar of a track's pattern on its own. Bars overlap when they play, as notes that ring on do, so they add up
 * to what the notes sound like, whichever bars a loop or a seek puts next to each other. Bars that repeat render once.
 */
export async function recordTrack<T>(render: (pattern: Pattern, options: RenderOptions) => Promise<Audio>, pattern: Pattern,
  { cps, length, sampleRate, sample = 0, signal, progress, keep }: RecordOptions<T>): Promise<Recording<T>> {
  const bars = new Map<string, number>()
  for (let bar = 0; bar < length; bar++) {
    const key = barKey(pattern, bar, length)
    if (key !== undefined && !bars.has(key)) bars.set(key, bar)
  }
  const segments = new Map<string, Segment<T>>()
  const left = [...bars]
  let tail = Math.max(0.5, ...left.flatMap(([, bar]) => starts(pattern, bar).map(hap => ringing(hap, bar, cps, sample))))
  while (left.length) {
    if (tail > longest) throw new Error('This track rings on for too long to freeze. A long echo, space or sample does that.')
    const step = 1 + Math.ceil(tail * cps)
    const some = left.slice(0, Math.max(1, Math.floor(batch * cps / step)))
    const places = some.map(([, bar]) => bar)
    const before = segments.size
    const { channels } = await render(spaced(pattern, places, step), {
      cps, cycles: some.length * step, tail: 0, sampleRate, signal,
      place: cycle => places[Math.floor(cycle / step)] + cycle % step,
      progress: done => progress((before + done * some.length) / bars.size),
    })
    signal.throwIfAborted()
    const frames = step / cps * sampleRate
    const cuts = some.map((_, i) => channels.map(samples => samples.subarray(Math.round(i * frames), Math.round((i + 1) * frames))))
    if (cuts.some(cut => peak(cut.map(samples => samples.subarray(-Math.round(sampleRate * pause)))) > quiet)) {
      tail *= 2
      continue
    }
    some.forEach(([key], i) => {
      const kept = trim(cuts[i])
      segments.set(key, { cps, buffer: kept.length ? keep(kept) : undefined })
    })
    left.splice(0, some.length)
  }
  const cycles = new Map<number, Segment<T> | undefined>()
  return {
    at(cycle) {
      if (!cycles.has(cycle)) cycles.set(cycle, segments.get(barKey(pattern, cycle, length) ?? ''))
      return cycles.get(cycle)
    },
  }
}
