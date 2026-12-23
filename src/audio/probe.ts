import { getSound } from '@strudel/webaudio'
import { createDropouts, createEstimate, createLedger, type Blocks, type TrackLoad } from './load.ts'
import loadUrl from './load.worklet.ts?worker&url'

export type Load = {
  /** From 0 to 1. Undefined where the browser gives no way to measure it. */
  cpu?: number
  voices: number
  /** Reports in which the sound broke up since playback started, and whether this is one. */
  dropouts: number
  broken: boolean
  tracks: TrackLoad[]
}

const ledger = createLedger(() => performance.now() / 1000)
const watched = new WeakSet<object>()

/**
 * Count the voices of a sound while they play, by the track that plays them. SuperDough keeps its own count to itself,
 * so this listens to when each voice starts and ends. A voice without a track, as in an export, is not counted.
 */
export function watchVoices(name: string) {
  const sound = getSound(name)
  if (!sound || watched.has(sound)) return
  watched.add(sound)
  const { onTrigger } = sound
  sound.onTrigger = (time, value, onended, cps) => {
    const { crustTrack } = value
    if (typeof crustTrack !== 'string') return onTrigger(time, value, onended, cps)
    const leave = ledger.enter(crustTrack, value)
    let playing = true
    const end = () => {
      if (playing) leave()
      playing = false
    }
    const handle = onTrigger(time, value, () => {
      end()
      onended()
    }, cps)
    // The caller waits for the same promise as before, so counting never delays a note.
    Promise.resolve(handle).then(started => started || end(), end)
    return handle
  }
}

/** Measures what playback costs, twice a second while the audio context runs. */
export function createProbe(report: (load: Load) => void) {
  let current: AudioContext | undefined
  let node: AudioWorkletNode | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let dropouts = 0

  function send(cpu: number | undefined, broken: boolean) {
    if (broken) dropouts++
    report({ cpu, broken, dropouts, ...ledger.read() })
  }

  return {
    /** Playback never waits for the probe, and plays without it where it cannot load. */
    async attach(context: AudioContext) {
      current = context
      try {
        await context.audioWorklet.addModule(loadUrl)
      } catch {
        return
      }
      if (current !== context) return
      const estimate = createEstimate(context.sampleRate)
      const broke = createDropouts()
      let heard = 0
      node = new AudioWorkletNode(context, 'crust-load', { numberOfInputs: 0, numberOfOutputs: 1 })
      // It writes nothing to its output. It runs in every browser because the output leads to the speakers.
      node.connect(context.destination)
      node.port.onmessage = ({ data }: MessageEvent<Blocks>) => {
        heard = context.currentTime
        const stats = (context as AudioContext & { playbackStats?: { underrunEvents: number } }).playbackStats
        send(estimate(data), broke(data.late, stats?.underrunEvents))
      }
      // An audio thread with no time to spare stops reporting while its clock goes on.
      clearInterval(timer)
      timer = setInterval(() => {
        if (heard && context.currentTime - heard > 1.5) send(1, true)
      }, 1000)
    },
    /** Playback starts, so earlier dropouts no longer matter. */
    reset() { dropouts = 0 },
    detach() {
      clearInterval(timer)
      node?.port.close()
      node = current = undefined
      ledger.clear()
      report({ voices: 0, dropouts: 0, broken: false, tracks: [] })
    },
  }
}
