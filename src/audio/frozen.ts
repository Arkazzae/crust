import type { Pattern } from '@strudel/core'
import { getAudioContext, getSuperdoughAudioController } from '@strudel/webaudio'
import type { Segment } from './freeze.ts'

/** A bar of a frozen track in the mix, at the bar's start. */
export type FrozenBar = { crustTrack: string, crustSegment: Segment, orbit: number }

type Playing = { track: string, cycle: number, segment: Segment, until: number, stop?(at: number): void }

// Seconds a bar takes to fade when its track plays its notes again.
const fade = 0.01

/**
 * Plays the bars of frozen tracks. Each goes to the bus of its track after the effects, which it already holds, so Pump
 * lowers it like the notes. The notes stay in the mix, and those of a bar that plays from its recording are left out.
 * Playback that starts inside a bar therefore plays its notes until the next bar comes.
 */
export function createFrozen() {
  let playing: Playing[] = []

  /** Let go of a bar from the time the first live note can sound. */
  function release(item: Playing, at: number) {
    playing = playing.filter(other => other !== item)
    item.stop?.(at)
  }

  return {
    play({ crustTrack: track, crustSegment: segment, orbit }: FrozenBar, time: number, cycle: number, cps: number) {
      // A tempo that is tried out does not fit the recording.
      if (segment.cps !== cps) return
      const context = getAudioContext()
      const item: Playing = { track, cycle: Math.round(cycle), segment, until: time + 1 / cps }
      playing = playing.filter(({ until }) => until > context.currentTime)
      playing.push(item)
      if (!segment.buffer) return
      const source = new AudioBufferSourceNode(context, { buffer: segment.buffer })
      const gain = new GainNode(context)
      source.connect(gain).connect(getSuperdoughAudioController().getOrbit(orbit).summingNode)
      source.onended = () => gain.disconnect()
      // A page that was held up starts the bar where it would be by now.
      const late = Math.max(0, context.currentTime - time)
      source.start(time + late, late)
      item.stop = at => {
        const from = Math.max(at - fade, context.currentTime)
        gain.gain.setValueAtTime(1, from)
        gain.gain.linearRampToValueAtTime(0, from + fade)
        source.stop(from + fade)
      }
    },
    /** Whether a note of this track is part of a bar that plays from its recording. */
    covers(track: string, cycle: number) {
      return playing.some(item => item.track === track && item.cycle === Math.floor(cycle + 1e-6))
    },
    /** The mix changed. A bar goes on if it is still in it. What rings on from an earlier one is let be, as with notes. */
    keep(mix: Pattern, at: number) {
      for (const item of playing.filter(({ until }) => until > at)) {
        const now = mix.queryArc(item.cycle, item.cycle + 1 / 64) as unknown as { value: Partial<FrozenBar> }[]
        if (!now.some(({ value }) => value.crustSegment === item.segment)) release(item, at)
      }
    },
    /** The tempo changes, so every track plays its notes from now on. */
    cut(at: number) {
      for (const item of playing.filter(({ until }) => until > at)) release(item, at)
    },
    /** Playback stops, and SuperDough lets go of the buses the bars play on. */
    clear() {
      for (const item of playing) item.stop?.(0)
      playing = []
    },
  }
}
