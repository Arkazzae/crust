import { note, stack } from '@strudel/core'
import { mini } from '@strudel/mini'
import { bars, readProject, type Parameter, type Track } from '../project/read.ts'

function voice(track: Track) {
  let pattern = note(mini(track.notes)).s(track.synth)
  for (const key of Object.keys(track.controls) as Parameter[]) {
    pattern = pattern[key](track.controls[key]!.value)
  }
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

export function monitorMix(project: Score) {
  const defaults = () => project.tracks.map(track => ({
    gain: track.controls.gain?.value ?? 1, muted: false, solo: false,
  }))
  const channels = defaults()
  const reset = () => channels.splice(0, channels.length, ...defaults())
  const audible = (index: number) => !channels[index].muted &&
    (channels[index].solo || !channels.some(channel => channel.solo))
  function pattern() {
    return stack(...project.tracks.map((track, i) =>
      track.pattern.gain(audible(i) ? channels[i].gain : 0)))
  }
  return { channels, audible, pattern, reset }
}
