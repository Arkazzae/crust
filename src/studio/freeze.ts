import { closeRenderer, openRenderer } from '../audio/background.ts'
import { recordTrack, type Recording } from '../audio/freeze.ts'
import { ownUrl } from '../audio/own.ts'
import { basisOf, freezePattern, sameBasis, type Basis, type Voice } from '../audio/score.ts'
import { loadedBank } from '../audio/sounds.ts'
import { isOwnName } from '../project/samples.ts'
import type { Session } from '../session/session.ts'

export interface FreezeActions {
  /** The sample rate playback has. */
  rate(): number
  /** Load the sound of a track, asking first if needed. False when it is not ready. */
  sounds(tracks: readonly Voice[]): Promise<boolean>
  /** The file an own sample plays, which can change while its name stays. */
  sample(name: string): { hash: string, seconds: number } | undefined
  /** A track froze or plays live again, so playback and the views change. */
  changed(): void
  /** Show how far a recording is. */
  progress(): void
  say(text: string): void
  report(error: unknown): void
}

/** How far a track is: a share while it freezes, 0 while it waits, 1 once it is frozen. */
export type Frost = { frozen: boolean, done: number }
export type Freezer = ReturnType<typeof mountFreeze>

// Recordings are uncompressed. A track of eight bars with a short reverb takes about 15 MB.
const room = 400 * 1024 * 1024

const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)

/**
 * Freezing plays a track from a recording of it, so its synth and effects cost next to nothing. The recordings live in
 * this tab. The source never changes, and any change to what a track was recorded from brings it back live.
 */
export function mountFreeze(session: Session, actions: FreezeActions) {
  type Origin = Basis & { file?: string }
  const recordings = new Map<string, { origin: Origin, recording: Recording, bytes: number }>()
  let queue: string[] = []
  let running: { id: string, origin: Origin, abort: AbortController, done: number } | undefined

  const trackOf = (id: string) => session.project.tracks.find(track => track.id === id)
  const originOf = (track: Voice): Origin => ({ ...basisOf(session.project, track), file: actions.sample(track.synth)?.hash })
  function holds(track: Voice | undefined, origin: Origin) {
    const now = track && originOf(track)
    return !!now && sameBasis(origin, now) && origin.file === now.file
  }

  function stateOf(id: string): Frost | undefined {
    if (recordings.has(id)) return { frozen: true, done: 1 }
    if (running?.id === id) return { frozen: false, done: running.done }
    return queue.includes(id) ? { frozen: false, done: 0 } : undefined
  }

  async function record(track: Voice) {
    const abort = new AbortController()
    const now = running = { id: track.id, origin: originOf(track), abort, done: 0 }
    const { signal } = abort
    actions.progress()
    if (!await actions.sounds([track])) return
    signal.throwIfAborted()
    const own = isOwnName(track.synth) && await ownUrl(track.synth)
    const bank = own ? [own] : loadedBank(track.synth)
    const renderer = await openRenderer()
    if (bank) await renderer.load({ [track.synth]: bank })
    signal.throwIfAborted()
    const sampleRate = actions.rate()
    let bytes = 0
    const recording = await recordTrack(renderer.render, freezePattern(session.project.tracks, track), {
      cps: session.project.cps, length: session.project.length, sampleRate, sample: actions.sample(track.synth)?.seconds, signal,
      progress(done) {
        now.done = done
        actions.progress()
      },
      keep(channels) {
        bytes += channels.length * channels[0].length * 4
        if ([...recordings.values()].reduce((sum, item) => sum + item.bytes, bytes) > room) {
          throw new Error(`Freezing ${track.name} would take too much memory.${recordings.size ? ' Unfreeze another track first.' : ''}`)
        }
        const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate })
        channels.forEach((samples, i) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, i))
        return buffer
      },
    })
    recordings.set(track.id, { origin: now.origin, recording, bytes })
    actions.say(`${track.name} is frozen.`)
  }

  // One at a time. A render keeps a processor core busy, and playback needs the others.
  async function work() {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const track = trackOf(id)
      if (!track) continue
      try {
        await record(track)
      } catch (error) {
        // An edit or the button stopped it. In either case there is nothing to report.
        if (!running?.abort.signal.aborted) actions.report(error)
      }
      running = undefined
      actions.changed()
    }
    closeRenderer()
  }

  return {
    stateOf,
    /** The recording a track plays from, unless the track is not what was recorded, as while a dial turns. */
    recordingOf(track: Voice) {
      const item = recordings.get(track.id)
      return item && holds(track, item.origin) ? item.recording : undefined
    },
    /** Freeze a track, stop freezing it, or bring it back live. */
    toggle(index: number) {
      const { id, name } = session.project.tracks[index]
      if (recordings.delete(id)) actions.say(`${name} plays live again.`)
      else if (running?.id === id) running.abort.abort()
      else if (queue.includes(id)) queue = queue.filter(item => item !== id)
      else {
        queue.push(id)
        if (!running) void work()
      }
      actions.changed()
    },
    /** What the button for a track does now. */
    labelOf(index: number) {
      const state = stateOf(session.project.tracks[index].id)
      if (!state) return 'Freeze track'
      return state.frozen ? 'Unfreeze track' : `Cancel freezing (${Math.round(state.done * 100)}%)`
    },
    /** The project changed. Let go of what no longer matches it. */
    sync() {
      const thawed: string[] = []
      for (const [id, { origin }] of recordings) {
        const track = trackOf(id)
        if (holds(track, origin)) continue
        recordings.delete(id)
        if (track) thawed.push(track.name)
      }
      if (running && !holds(trackOf(running.id), running.origin)) {
        const track = trackOf(running.id)
        if (track && !running.abort.signal.aborted) actions.say(`${track.name} changed, so it stays live.`)
        running.abort.abort()
      }
      if (thawed.length) actions.say(`${list(thawed)} changed, so ${thawed.length > 1 ? 'they play' : 'it plays'} live again.`)
    },
  }
}
