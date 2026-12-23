import { note, Pattern, stack, type Hap } from '@strudel/core'
import { mini } from '@strudel/mini'
import type { Recording } from './freeze.ts'
import type { FrozenBar } from './frozen.ts'
import { full, notesIn, readGrid, velocitiesOf, velocityBar, velocityTokens, type Bar } from '../project/grid.ts'
import { assignIdentities, identity, type Identity } from '../project/identity.ts'
import { lowered, orbitOf, roomRest, sizing } from '../project/orbits.ts'
import {
  defaultBars, limits, maxBars, readProject, soundAt, SourceError, valueAt, type Argument, type Parameter, type Track,
} from '../project/read.ts'

type Sound = Pick<Track, 'notes' | 'synth' | 'sounds' | 'controls'> & {
  velocity?: Pick<NonNullable<Track['velocity']>, 'text' | 'literal'>
}

/** Values for whole bars as mini reads them, such as <3400@4 1200@4>. */
export function barText(bars: readonly (number | string)[]) {
  const runs: { value: number | string, count: number }[] = []
  for (const value of bars) {
    const last = runs.at(-1)
    if (last?.value === value) last.count++
    else runs.push({ value, count: 1 })
  }
  return `<${runs.map(({ value, count }) => count > 1 ? `${value}@${count}` : value).join(' ')}>`
}

/** What a control call plays: a number, or a pattern of one value per bar. */
export function argument({ value, bars }: Pick<Argument, 'value' | 'bars'>) {
  return bars ? mini(barText(bars)) : value
}

function toPattern(track: Sound) {
  let pattern = note(mini(track.notes))
  if (track.velocity) {
    let levels
    try {
      levels = mini(track.velocity.text)
    } catch {
      throw new SourceError('Check the numbers and groups inside velocity().', track.velocity.literal)
    }
    pattern = pattern.velocity(levels)
  }
  pattern = pattern.s(track.sounds ? mini(barText(track.sounds)) : track.synth)
  for (const key of Object.keys(track.controls) as Parameter[]) {
    pattern = pattern[key](argument(track.controls[key]!))
  }
  return pattern
}

/** A note of a track, in bars from the project's start. Taken marks one from a take that is still recording. */
export type NoteEvent = { start: number, duration: number, note: string, velocity: number, taken?: boolean }

/**
 * The notes of one bar on the step grid, as Strudel plays them. The steps already say when each note starts and ends,
 * so an edit does not have to query every bar of its track.
 */
function barEvents(index: number, tokens: readonly string[], values: readonly number[]): NoteEvent[] {
  return notesIn(tokens).flatMap(({ step, length, pitches }) => pitches.map(note =>
    ({ start: index + step / tokens.length, duration: length / tokens.length, note, velocity: values[step] })))
}

/** The notes of a rule, which only Strudel can work out. */
function query(pattern: ReturnType<typeof toPattern>, length: number) {
  // A speed change can expand a short literal. Stop querying as soon as the track is over budget.
  const events: NoteEvent[] = []
  for (let bar = 0; bar < length; bar++) {
    for (const hap of pattern.queryArc(bar, bar + 1)) {
      if (!hap.hasOnset()) continue
      events.push({
        start: Number(hap.whole.begin),
        duration: Number(hap.duration),
        note: String(hap.value.note).toLowerCase(),
        velocity: typeof hap.value.velocity === 'number' ? hap.value.velocity : 1,
      })
      if (events.length > limits.events) return events
    }
  }
  return events
}

export type Voice = Track & Identity & {
  pattern: ReturnType<typeof toPattern>
  events: NoteEvent[]
  /** Present when Studio can edit each step. Other rules play and display read-only. */
  grid?: Bar[]
  /** The control a dial is previewing in this pattern. The source does not have its value yet. */
  dial?: Parameter
}
export type Score = Omit<ReturnType<typeof readProject>, 'tracks'> & {
  tracks: Voice[]
  /** Bars in one pass of the project. Playback, the Arranger and exports loop over them. */
  length: number
}

function voice(track: Track & Identity, length: number, previous?: Voice, same = false): Voice {
  try {
    const calls: Record<string, { bars?: readonly unknown[], start: number, end: number }> = { ...track.controls, s: { ...track.sound, bars: track.sounds } }
    for (const [key, { bars, start, end }] of Object.entries(calls)) {
      // The values start over with every pass of the project, or a bar would sound different the next time round.
      if (bars && length % bars.length) {
        throw new SourceError(`.${key}() has values for ${bars.length} bars, and the project has ${length}. Give each bar a value.`, { start, end })
      }
    }
    const pattern = toPattern(track)
    const sameNotes = same && previous?.notes === track.notes && previous.velocity?.text === track.velocity?.text &&
      previous.controls.fast?.value === track.controls.fast?.value &&
      previous.controls.slow?.value === track.controls.slow?.value
    const grid = readGrid(track, length)
    const events = sameNotes ? previous.events
      : grid?.flatMap((bar, i) => barEvents(i, bar.steps.map(step => step.note), velocitiesOf(bar))) ?? query(pattern, length)
    if (events.length > limits.events || events.some(e => !/^[a-g][#b]?[0-8]$/.test(e.note)
      || !Number.isFinite(e.start) || !Number.isFinite(e.duration))) {
      throw new SourceError(`Use up to 4096 pitched notes per track over ${length} cycles.`, track.literal)
    }
    return { ...track, pattern, events, grid }
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw new SourceError('Check the pitches, groups and repeats inside note().', track.literal)
  }
}

// The bar count most step-grid tracks share sets the project's length, the longer one on a tie.
// A track with another count plays as a rule until it is given the same length in Code.
// Velocity has no vote, so a typing slip in it cannot change the length of the project.
function lengthOf(tracks: Track[]) {
  const counts = new Map<number, number>()
  for (const track of tracks) {
    const bars = readGrid({ ...track, velocity: undefined })?.length
    if (bars && bars <= maxBars) counts.set(bars, (counts.get(bars) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? defaultBars
}

export function score(source: string, previous?: Score, ids?: Identity[]): Score {
  const project = readProject(source)
  const length = lengthOf(project.tracks)
  const identities = ids?.map(identity) ?? assignIdentities(project.tracks, previous?.tracks, length)
  if (identities.length !== project.tracks.length || identities.some(item => item.clips.length !== length)) {
    throw new Error('Track data does not match the saved source.')
  }
  const same = previous?.length === length
  const tracks = project.tracks.map((data, i) => {
    const track = { ...data, ...identities[i] }
    const original = previous?.tracks.find(voice => voice.id === track.id)
    // Always use fresh offsets. Reuse playback data for unchanged expressions.
    if (same && original && previous.source.slice(original.start, original.end) === source.slice(track.start, track.end)) {
      return { ...track, events: original.events, pattern: original.pattern, grid: readGrid(track, length) }
    }
    return voice(track, length, original, same)
  })
  return { ...project, tracks, length }
}

/**
 * A note on a bus where no track sets the size of the reverb. While playing, SuperDough would keep the last size it
 * was given, for example after an undo, so the note names the size it falls back to.
 */
export function atRest<T extends { room?: unknown, roomsize?: unknown }>(value: T): T {
  return Number(value.room) > 0 && value.roomsize === undefined ? { ...value, roomsize: roomRest } : value
}

/** The size of reverb another track gives the bus of one that sets none. */
function sharedSize(tracks: readonly Voice[], track: Voice) {
  return track.controls.roomsize ? undefined : sizing(tracks, orbitOf(track)).at(-1)?.controls.roomsize
}

/** A track's pattern with the size of reverb it shares. The two tracks sound the same this way when only one plays. */
function onSharedBus(tracks: readonly Voice[], track: Voice, pattern: Pattern = track.pattern): Pattern {
  const size = sharedSize(tracks, track)
  return size ? pattern.roomsize(argument(size)) : pattern
}

/**
 * What is left of a muted track that lowers another one with Pump. SuperDough makes the dip, then stops at the rest
 * before it builds a voice.
 */
export function dipOnly({ note, orbit, duckorbit, duckdepth, duckonset, duckattack }: Hap['value']) {
  return { note, s: '~', orbit, duckorbit, duckdepth, duckonset, duckattack }
}

function withoutDips(pattern: Pattern) {
  return pattern.withValue(value => {
    const copy = { ...value }
    delete copy.duckorbit
    return copy
  })
}

/**
 * What the output needs to know about a note besides its sound, which SuperDough ignores: the track, for the load
 * monitor, and whether Pump lowers its bus, which then needs a reverb of its own.
 */
export function marked<T extends object>(tracks: readonly Pick<Track, 'controls'>[], track: Pick<Voice, 'id' | 'controls'>, value: T) {
  return { ...value, crustTrack: track.id, crustOwnRoom: lowered(tracks, orbitOf(track)) }
}

/** What a frozen track was recorded from. The recording holds for as long as none of it changes. */
export type Basis = { pattern: Pattern, cps: number, size: string }

export function basisOf({ tracks, cps }: Pick<Score, 'tracks' | 'cps'>, track: Voice): Basis {
  const size = track.controls.room && sharedSize(tracks, track)
  return { pattern: track.pattern, cps, size: size ? String(size.bars ?? size.value) : '' }
}

export function sameBasis(a: Basis, b: Basis) {
  return a.pattern === b.pattern && a.cps === b.cps && a.size === b.size
}

/** A track on its own for its recording, with its effects. Its dips stay out, because Pump works while playing. */
export function freezePattern(tracks: readonly Voice[], track: Voice) {
  return onSharedBus(tracks, track, withoutDips(track.pattern))
}

/** The bars of a frozen track, one value at the start of each bar that was recorded. */
function frozenBars(recording: Recording, track: Voice) {
  const bars = note(0)
  return new Pattern(state => bars.query(state).flatMap(hap => {
    const segment = recording.at(Number(hap.whole.begin))
    if (!segment) return []
    return [hap.withValue((): FrozenBar => ({ crustTrack: track.id, crustSegment: segment, orbit: orbitOf(track) }))]
  }))
}

// Mute and solo change only what this tab plays. Track gain and pan are part of the Strudel source.
export function monitorMix(project: Score) {
  const defaults = () => project.tracks.map(() => ({ muted: false, solo: false }))
  const channels = defaults()
  function reset() {
    // Mounted buttons keep references to their channels.
    defaults().forEach((value, i) => Object.assign(channels[i], value))
  }
  function update(next: Score) {
    const previous = project
    project = next
    const values = next.tracks.map(track => {
      const old = previous.tracks.findIndex(item => item.id === track.id)
      return channels[old] ?? { muted: false, solo: false }
    })
    channels.splice(0, channels.length, ...values)
  }
  const audible = (index: number) => !channels[index].muted &&
    (channels[index].solo || !channels.some(channel => channel.solo))
  // A track whose sampled instrument has not loaded stays out, so SuperDough never asks for it. A frozen one has the bars
  // of its recording ahead of its notes, and the output plays one or the other.
  function pattern(tracks = project.tracks, playable: (track: Voice) => boolean = () => true,
    frozen: (track: Voice) => Recording | undefined = () => undefined) {
    const playing = tracks.filter(playable)
    const heard = tracks.filter((track, i) => playable(track) && audible(i))
    return stack(...tracks.flatMap((track, i) => {
      if (!playable(track)) return []
      // At gain 0 a muted note would still cost as much as one that is heard, so it is not played at all.
      if (!audible(i)) return track.controls.duckorbit ? [track.pattern.withValue(dipOnly)] : []
      const music = sizing(heard, orbitOf(track)).length ? track.pattern : onSharedBus(playing, track).withValue(atRest)
      const recording = frozen(track)
      return [...recording ? [frozenBars(recording, track)] : [], music.withValue(value => marked(tracks, track, value))]
    }))
  }
  return { channels, audible, pattern, reset, update }
}

/**
 * The mix as the transport plays it when it loops over some of the bars, or when a take changes it from one pass to
 * the next. The route gives the project's position at each cycle, always whole bars away, so a note keeps its place in
 * the bar and its time on the transport's own count. The mix is asked for on every cycle, by its number.
 */
export function alongRoute(mix: (cycle: number) => Pattern, route: (cycle: number) => number) {
  return new Pattern(state => {
    const cycle = Number(state.span.begin)
    return mix(Math.floor(cycle)).late(Math.round(cycle - route(cycle))).query(state)
  }).splitQueries()
}

/**
 * A track that plays one bar of steps in every cycle, with the sound it has in that bar of the project. A dial that is turning is heard at the value
 * it shows, as in the rest of the mix.
 */
export function barPattern(track: Voice, at: number, bar: { tokens: readonly string[], values: readonly number[] },
  dial?: { control: Parameter, value: number }) {
  const controls = Object.fromEntries(Object.entries(track.controls).map(([key, arg]) =>
    [key, arg.bars ? { ...arg, value: valueAt(arg, at), bars: undefined } : arg]))
  const pattern = toPattern({
    synth: soundAt(track, at), controls, notes: `[${bar.tokens.join(' ')}]`,
    velocity: full([bar]) ? undefined : { text: velocityBar(bar), literal: track.literal },
  })
  return dial ? pattern[dial.control](dial.value) : pattern
}

/**
 * A step-grid track as it looks with other notes, for the views while a take records. Fresh holds the steps, counted
 * from the first bar, where the take starts a note. The places in the source stay those of the written notes, and the
 * pattern too, so this is never played or edited.
 */
export function withTake(track: Voice, bars: readonly { tokens: readonly string[], values: readonly number[] }[], fresh: ReadonlySet<number>): Voice {
  const events: NoteEvent[] = []
  const grid = track.grid!.map((written, index): Bar => {
    const { tokens, values } = bars[index]
    const count = tokens.length
    const taken = new Set<number>()
    for (const { step, length, pitches } of notesIn(tokens)) {
      const mark = fresh.has(index * count + step) ? { taken: true } : {}
      for (const note of pitches) {
        events.push({ start: index + step / count, duration: length / count, note, velocity: values[step], ...mark })
      }
      if (mark.taken) for (let i = 0; i < length; i++) taken.add(step + i)
    }
    const levels = velocityTokens(tokens, values)
    return {
      start: written.start, end: written.end,
      steps: tokens.map((note, i) => ({ ...written.steps[i], note, ...taken.has(i) ? { taken: true } : {} })),
      velocity: { start: written.end, end: written.end, steps: levels.map(text => ({ start: written.end, end: written.end, text })) },
    }
  })
  return { ...track, events, grid }
}

/**
 * One track as its stem or a selected-track export plays it. Tracks that lower this one with Pump
 * play along silently, so its dips land as they do in the mix. Its own dips on other orbits are left out,
 * because nothing plays there. It keeps the size of reverb another track gives their bus.
 */
export function stemPattern(tracks: readonly Voice[], index: number) {
  const track = tracks[index]
  const orbit = orbitOf(track)
  const target = track.controls.duckorbit?.value
  const alone = target !== undefined && target !== orbit ? withoutDips(track.pattern) : track.pattern
  const own = onSharedBus(tracks, track, alone)
  const triggers = tracks.filter((other, i) => i !== index && other.controls.duckorbit?.value === orbit)
  return triggers.length ? stack(own, ...triggers.map(other => other.pattern.gain(0).delay(0).room(0))) : own
}
