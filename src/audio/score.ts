import { note, stack } from '@strudel/core'
import { mini } from '@strudel/mini'
import { bars, readProject, SourceError, type Parameter, type Track } from '../project/read.ts'

function toPattern(track: Track) {
  let pattern = note(mini(track.notes)).s(track.synth)
  for (const key of Object.keys(track.controls) as Parameter[]) {
    pattern = pattern[key](track.controls[key]!.value)
  }
  return pattern
}

function query(pattern: ReturnType<typeof toPattern>) {
  return pattern.queryArc(0, bars).filter(hap => hap.hasOnset()).map(hap => ({
    start: Number(hap.whole.begin),
    duration: Number(hap.duration),
    note: String(hap.value.note).toLowerCase(),
  }))
}

export type Voice = Track & { pattern: ReturnType<typeof toPattern>, events: ReturnType<typeof query> }
export type Score = Omit<ReturnType<typeof readProject>, 'tracks'> & { tracks: Voice[] }

function voice(track: Track, previous?: Voice): Voice {
  try {
    const pattern = toPattern(track)
    const events = previous?.notes === track.notes ? previous.events : query(pattern)
    if (events.length > 512 || events.some(e => !/^[a-g][#b]?[0-8]$/.test(e.note)
      || !Number.isFinite(e.start) || !Number.isFinite(e.duration))) {
      throw new SourceError('Use up to 512 pitched notes per track over eight cycles.', track.literal)
    }
    return { ...track, pattern, events }
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw new SourceError('Check the pitches, groups and repeats inside note().', track.literal)
  }
}

export function score(source: string, previous?: Score): Score {
  const project = readProject(source)
  const tracks = project.tracks.map((track, i) => {
    const original = previous?.tracks[i]
    // Always use fresh offsets. Reuse playback data for unchanged expressions.
    if (original && previous.source.slice(original.start, original.end) === source.slice(track.start, track.end)) {
      return { ...track, events: original.events, pattern: original.pattern }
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
      const current = channels[index]
      if (!current) return channel
      // A fader left at its default follows a gain change in Code.
      if (current.gain === level(previous.tracks[index])) current.gain = channel.gain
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
