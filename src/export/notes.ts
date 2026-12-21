import type { Score } from '../audio/score.ts'
import { midi } from '../project/grid.ts'
import type { MidiTrack } from './midi.ts'

/** The MIDI channel for each track. Channel 10 (index 9) is kept for the drum synth. */
export function channels(synths: readonly string[]) {
  let next = 0
  return synths.map(synth => {
    if (synth === 'sbd') return 9
    if (next === 9) next++
    return next++ % 16
  })
}

// Query each track the way playback does, so patterns that change between loops export as heard.
export function midiTracks(project: Pick<Score, 'tracks'>, cycles: number): MidiTrack[] {
  const assigned = channels(project.tracks.map(track => track.synth))
  return project.tracks.map((track, i) => ({
    name: track.name,
    channel: assigned[i],
    notes: track.pattern.queryArc(0, cycles).filter(hap => hap.hasOnset()).flatMap(hap => {
      const name = String(hap.value.note)
      if (!/^[a-g][#b]?\d$/i.test(name)) return []
      // superdough multiplies gain by velocity. A note that rounds to 0 would read as a note-off.
      const gain = typeof hap.value.gain === 'number' ? hap.value.gain : 0.8
      const level = typeof hap.value.velocity === 'number' ? hap.value.velocity : 1
      const velocity = Math.round(127 * Math.min(1, gain * level))
      if (velocity < 1) return []
      return [{
        // One cycle is one 4/4 bar.
        start: Number(hap.whole.begin) * 4,
        duration: Number(hap.duration) * 4,
        pitch: midi(name),
        velocity,
      }]
    }).sort((a, b) => a.start - b.start || a.pitch - b.pitch),
  }))
}
