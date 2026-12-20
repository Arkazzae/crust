import { note, stack } from '@strudel/core'
import { mini } from '@strudel/mini'
import { readGrid, type Bar } from '../project/grid.ts'
import { assignIdentities, identity, type Identity } from '../project/identity.ts'
import { bars, readProject, SourceError, type Parameter, type Track } from '../project/read.ts'

function toPattern(track: Track) {
  let pattern = note(mini(track.notes)).s(track.synth)
  for (const key of Object.keys(track.controls) as Parameter[]) {
    pattern = pattern[key](track.controls[key]!.value)
  }
  return pattern
}

function query(pattern: ReturnType<typeof toPattern>) {
  // A speed change can expand a short literal. Stop querying as soon as the track is over budget.
  const events = []
  for (let bar = 0; bar < bars; bar++) {
    for (const hap of pattern.queryArc(bar, bar + 1)) {
      if (!hap.hasOnset()) continue
      events.push({
        start: Number(hap.whole.begin),
        duration: Number(hap.duration),
        note: String(hap.value.note).toLowerCase(),
      })
      if (events.length > 512) return events
    }
  }
  return events
}

export type Voice = Track & Identity & {
  pattern: ReturnType<typeof toPattern>
  events: ReturnType<typeof query>
  /** Present when Studio can edit each step. Other rules play and display read-only. */
  grid?: Bar[]
}
export type Score = Omit<ReturnType<typeof readProject>, 'tracks'> & { tracks: Voice[] }

function voice(track: Track & Identity, previous?: Voice): Voice {
  try {
    const pattern = toPattern(track)
    const sameNotes = previous?.notes === track.notes &&
      previous.controls.fast?.value === track.controls.fast?.value &&
      previous.controls.slow?.value === track.controls.slow?.value
    const events = sameNotes ? previous.events : query(pattern)
    if (events.length > 512 || events.some(e => !/^[a-g][#b]?[0-8]$/.test(e.note)
      || !Number.isFinite(e.start) || !Number.isFinite(e.duration))) {
      throw new SourceError('Use up to 512 pitched notes per track over eight cycles.', track.literal)
    }
    return { ...track, pattern, events, grid: readGrid(track) }
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw new SourceError('Check the pitches, groups and repeats inside note().', track.literal)
  }
}

export function score(source: string, previous?: Score, ids?: Identity[]): Score {
  const project = readProject(source)
  const identities = ids?.map(identity) ?? assignIdentities(project.tracks, previous?.tracks)
  if (identities.length !== project.tracks.length) throw new Error('Track data does not match the saved source.')
  const tracks = project.tracks.map((data, i) => {
    const track = { ...data, ...identities[i] }
    const original = previous?.tracks.find(voice => voice.id === track.id)
    // Always use fresh offsets. Reuse playback data for unchanged expressions.
    if (previous && original && previous.source.slice(original.start, original.end) === source.slice(track.start, track.end)) {
      return { ...track, events: original.events, pattern: original.pattern, grid: readGrid(track) }
    }
    return voice(track, original)
  })
  return { ...project, tracks }
}

const level = (track: Track) => track.controls.gain?.value ?? 1

export function monitorMix(project: Score) {
  const defaults = () => project.tracks.map(track => ({
    gain: level(track), muted: false, solo: false,
  }))
  const channels = defaults()
  function reset() {
    // Mounted faders keep references to their channels.
    defaults().forEach((value, i) => Object.assign(channels[i], value))
  }
  function update(next: Score) {
    const previous = project
    project = next
    const values = defaults().map((channel, index) => {
      const old = previous.tracks.findIndex(track => track.id === next.tracks[index].id)
      const current = channels[old]
      if (!current) return channel
      // A fader left at its default follows a gain change in Code.
      if (current.gain === level(previous.tracks[old])) current.gain = channel.gain
      return current
    })
    channels.splice(0, channels.length, ...values)
  }
  const audible = (index: number) => !channels[index].muted &&
    (channels[index].solo || !channels.some(channel => channel.solo))
  function pattern(tracks = project.tracks) {
    return stack(...tracks.map((track, i) => {
      const gain = audible(i) ? channels[i].gain : 0
      return gain === level(track) ? track.pattern : track.pattern.gain(gain)
    }))
  }
  return { channels, audible, pattern, reset, update }
}
