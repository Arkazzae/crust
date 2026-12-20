import { note, stack } from '@strudel/core'
import { mini } from '@strudel/mini'
import { bars, readProject, type Parameter, type Track } from '../project/read.ts'

function toPattern(track: Track) {
  let pattern = note(mini(track.notes)).s(track.synth)
  for (const key of Object.keys(track.controls) as Parameter[]) {
    pattern = pattern[key](track.controls[key]!.value)
  }
  return pattern
}

function voice(track: Track) {
  const pattern = toPattern(track)
  const events = pattern.queryArc(0, bars).filter(hap => hap.hasOnset()).map(hap => ({
    start: Number(hap.whole.begin),
    duration: Number(hap.duration),
    note: String(hap.value.note),
  }))
  return { ...track, pattern, events }
}

export function score(source: string) {
  const project = readProject(source)
  return { ...project, tracks: project.tracks.map(voice) }
}

export type Score = ReturnType<typeof score>
export type Voice = Score['tracks'][number]

// A literal cutoff edit can move later source ranges, but leaves every note intact.
// Re-read those ranges once and rebuild just the edited voice in source order.
export function rescoreCutoff(project: Score, source: string, index: number): Score {
  const next = readProject(source)
  const tracks = next.tracks.map((track, i) => ({
    ...track,
    events: project.tracks[i].events,
    pattern: i === index ? toPattern(track) : project.tracks[i].pattern,
  }))
  return { ...next, tracks }
}

export function monitorMix(project: Score) {
  const defaults = () => project.tracks.map(track => ({
    gain: track.controls.gain?.value ?? 1, muted: false, solo: false,
  }))
  const channels = defaults()
  const reset = () => channels.splice(0, channels.length, ...defaults())
  const audible = (index: number) => !channels[index].muted &&
    (channels[index].solo || !channels.some(channel => channel.solo))
  function pattern(tracks = project.tracks) {
    return stack(...tracks.map((track, i) =>
      track.pattern.gain(audible(i) ? channels[i].gain : 0)))
  }
  return { channels, audible, pattern, reset }
}
