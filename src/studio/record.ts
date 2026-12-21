import { audioTimeOf } from '../audio/live.ts'
import type { Clicks } from '../audio/output.ts'
import { barPattern, type Voice } from '../audio/score.ts'
import type { Transport } from '../audio/transport.ts'
import { placeChanges } from '../import/place.ts'
import { placeTake, takeBar, type TakeMode, type TakeNote } from '../live/take.ts'
import { velocitiesOf } from '../project/grid.ts'
import type { Session } from '../session/session.ts'
import { get, pressed } from './dom.ts'
import type { Played } from './live.ts'

export interface RecordPreferences {
  recordMode: TakeMode
  /** A click on every beat of a take, not only in the count-in. */
  recordClick: boolean
}

export interface RecordActions {
  transport: Transport
  audio: { setClicks(clicks: Clicks): void, setLayered(on: boolean): void, cycleAt(time: number): number | undefined }
  live: { readonly armed: boolean, listen(listener: (played: Played) => void): () => void }
  prefs: RecordPreferences
  savePrefs(): void
  /** Show a short message where the live hints appear. */
  say(text: string): void
  report(error: unknown): void
  /** Whether Studio is on show, so the take can be seen as it lands. */
  studio(): boolean
  /** An audio take shares the button, the count-in and the keys that stop a take. */
  voice: { readonly active: boolean, stop(stamp?: number): void, finish(stamp?: number): void, cancel(): void, render(): void }
}

type Take = {
  track: string
  name: string
  from: number
  length: number
  count: number
  cps: number
  mode: TakeMode
  notes: TakeNote[]
  open: Map<number, { velocity: number, start: number }>
}

// A take records the selected step-grid track from the cue, after a bar of clicks, and writes once when it stops.
export function mountRecorder(session: Session, actions: RecordActions) {
  const { transport, audio, prefs } = actions
  const button = get<HTMLButtonElement>('record')
  const modes = [...document.querySelectorAll<HTMLInputElement>('input[name=record-mode]')]
  const click = get<HTMLInputElement>('record-click')
  let take: Take | undefined
  // The bar an overdub played last, kept until its cycle, its notes or the track change.
  let layer: { key: readonly unknown[], voice: Voice } | undefined

  actions.live.listen(played => {
    if (!take || played.track !== take.track) return
    const cycle = audio.cycleAt(played.time)
    if (cycle === undefined) return
    if (played.kind === 'on') {
      take.open.set(played.note, { velocity: Math.max(0.01, Math.round(played.velocity / 127 * 100) / 100), start: cycle })
      return
    }
    const started = take.open.get(played.note)
    if (!started) return
    take.open.delete(played.note)
    take.notes.push({ pitch: played.note, velocity: started.velocity, start: started.start, end: Math.max(cycle, started.start) })
  })

  function problem() {
    const index = session.selected
    const track = session.project.tracks[index]
    if (!actions.studio()) return 'Switch to Studio to record.'
    if (session.dirty) return 'Apply or revert the Code draft to record.'
    if (!track) return 'Select a track to record into.'
    if (!track.grid) return `${track.name} plays as a rule, so it has no steps to record into. Give it the project's length in Code.`
    if (!actions.live.armed) return 'Turn on the computer keys or connect a MIDI device under Live, in the footer, to record.'
    return undefined
  }

  async function start() {
    const refused = problem()
    if (refused) return actions.say(refused)
    const track = session.project.tracks[session.selected]
    audio.setClicks(prefs.recordClick ? 'all' : 'count')
    // Starting playback marks the transport busy at once, before audio is ready, and puts the cue in the loop.
    const started = transport.record()
    take = {
      track: track.id, name: track.name, from: transport.position(), length: session.project.length,
      count: track.grid![0].steps.length, cps: session.project.cps, mode: prefs.recordMode, notes: [], open: new Map(),
    }
    audio.setLayered(take.mode === 'overdub')
    render()
    if (!await started) end()
    render()
  }

  /** The take no longer records, and playback goes back to the track as it is written. */
  function end() {
    take = layer = undefined
    audio.setClicks('off')
    audio.setLayered(false)
  }

  /** Why the take no longer fits its track, if it does not. */
  function misfit(current: Take) {
    const track = session.project.tracks.find(item => item.id === current.track)
    return !track ? `${current.name} was removed`
      : session.project.length !== current.length ? 'the project length changed'
      : session.project.cps !== current.cps ? 'the tempo changed'
      : !track.grid || track.grid[0].steps.length !== current.count ? `${track.name} changed its grid`
      : session.dirty ? 'a Code draft is open' : undefined
  }

  const written = (track: Voice) => track.grid!.map(bar => ({ tokens: bar.steps.map(step => step.note), values: velocitiesOf(bar) }))

  /**
   * The tracks as they play in one cycle. An overdub adds what its earlier cycles recorded, so each pass is heard in the
   * next one. The project itself changes only when the take ends.
   */
  function heard(cycle: number): Voice[] {
    const tracks = session.audibleTracks
    const index = take ? tracks.findIndex(track => track.id === take!.track) : -1
    if (!take || !take.notes.length || misfit(take) || !tracks[index]?.grid) return tracks
    const track = tracks[index]
    const dial = session.dialAt(index)
    const key = [cycle, transport.barAt(cycle), take.notes.length, track, dial?.value]
    if (!layer || key.some((value, i) => value !== layer!.key[i])) {
      const bar = takeBar(take.notes, written(track), cycle, { ...take, route: transport.barAt })
      layer = { key, voice: { ...track, pattern: barPattern(track, bar, dial) } }
    }
    const { voice } = layer
    return tracks.map((item, i) => i === index ? voice : item)
  }

  /** Write the take, as one undo step, before playback stops or moves. The time is when Stop was pressed. */
  function finish(stamp = performance.now()) {
    actions.voice.finish(stamp)
    const current = take
    if (!current) return
    end()
    render()
    // Without the loop, playback stops at the end of the project.
    const to = Math.min(audio.cycleAt(audioTimeOf(stamp)) ?? current.from, transport.end)
    for (const [pitch, note] of current.open) current.notes.push({ pitch, velocity: note.velocity, start: note.start, end: to })
    if (to <= current.from) return actions.say('Recording stopped during the count-in, so nothing changed.')
    const index = session.project.tracks.findIndex(track => track.id === current.track)
    const track = session.project.tracks[index]
    const changed = misfit(current)
    if (changed) return actions.say(`The take was not written, because ${changed} while recording.`)
    const result = placeTake(current.notes, written(track), {
      from: current.from, to, length: current.length, count: current.count, mode: current.mode, route: transport.barAt,
    })
    if (!result.changed) return actions.say(`Nothing new was recorded on ${track.name}.`)
    try {
      session.replaceNotes(index, result.bars)
    } catch (error) {
      return actions.report(error)
    }
    const notes = result.recorded === 1 ? '1 note' : `${result.recorded} notes`
    actions.say([`Recorded ${notes} on ${track.name}.`, ...placeChanges(result.counts, current.length)].join(' '))
  }

  /** Drop a take without writing it, when another project opens. */
  function cancel() {
    actions.voice.cancel()
    end()
    render()
  }

  async function toggle(stamp?: number) {
    if (actions.voice.active) return actions.voice.stop(stamp)
    if (take) {
      finish(stamp)
      transport.stop(transport.position())
      return
    }
    await start()
  }

  button.onclick = event => void toggle(event.timeStamp)
  for (const mode of modes) {
    mode.onchange = () => {
      if (!mode.checked) return
      prefs.recordMode = mode.value === 'overdub' ? 'overdub' : 'replace'
      actions.savePrefs()
      render()
    }
  }
  click.onchange = () => {
    prefs.recordClick = click.checked
    actions.savePrefs()
  }

  let shown = ''
  function render() {
    actions.voice.render()
    // A take ends with playback, however playback stopped.
    if (take && transport.state === 'idle') finish()
    const recording = !!take || actions.voice.active
    const counting = recording && transport.counting() > 0
    const mode = prefs.recordMode === 'overdub' ? 'overdub' : 'replace'
    const next = [recording, counting, mode, prefs.recordClick].join()
    if (next === shown) return
    shown = next
    pressed(button, recording)
    button.classList.toggle('counting', counting)
    button.title = recording ? 'Stop recording (R)' : `Record notes, ${mode === 'overdub' ? 'overdubbing' : 'replacing'} (R)`
    for (const item of modes) item.checked = item.value === mode
    click.checked = prefs.recordClick
  }
  render()

  return {
    toggle, finish, cancel, render, heard,
    /** Whether a take of notes or audio is recording. */
    get active() { return !!take || actions.voice.active },
    /** The count-in beat for the position display, or 0. */
    get beat() { return take || actions.voice.active ? transport.counting() : 0 },
  }
}
