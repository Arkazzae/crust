import { maxBars, soundAt, valueAt, type Parameter, type Track } from '../project/read.ts'
import { control } from './controls.ts'
import { devices, isOn, sectionOn, shapes, type Device, type Preset, type Section } from './devices.ts'

/** Bars a device plays with the same values, counted from 0. The last one is not included. */
export type Stretch = { from: number, to: number }
/** A control's value, or one for each bar of the project. */
export type Value = number | readonly number[]

type Controls = Track['controls']
type Sound = Pick<Track, 'controls' | 'synth' | 'sounds'>
type Song = { length: number, cps: number }

// What SuperDough plays without the call while the rest of the device sounds.
const unset: Partial<Record<Parameter, number>> = {
  lpq: 1, vibmod: 0.5, release: 0.01, phaser: 1, phaserdepth: 0.75, phasercenter: 1000, tremolo: 1, tremolodepth: 1,
  compressorRatio: 10, compressorRelease: 0.05, bpq: 1, duckdepth: 1, duckonset: 0, duckattack: 0.1,
  pwrate: 1, fmh: 1, fmdecay: 4, lpattack: 0.005, lpdecay: 0.14, pattack: 0.001, pdecay: 0.001,
}

/** The device that shows a control among its dials. Orbit shows release, which it shares with the envelope. */
function shownBy(key: Parameter) {
  return devices.find(item => item.controls.some(c => c.key === key))
}

/** Controls that follow the bars. Pump's target is one for the whole song. */
function followed(item: Device) {
  return item.controls.filter(c => !item.keeps?.includes(c.key))
}

/** Values that leave the device out of the sound, though its calls stay. Nova is the sound itself, so it has none. */
export function silence(item: Device): Preset {
  return item.sections ? {} : Object.fromEntries(followed(item).filter(c => c.off !== undefined).map(c => [c.key, c.off]))
}

/** The value of a call the track leaves out. */
function missing(key: Parameter, controls: Controls, bar: number, cps: number) {
  const { rest, off } = control(key)
  if (rest !== undefined) return rest
  // An echo without a time follows the tempo, and an LFO without a rate does too.
  if (key === 'delaytime') return Math.min(1, 3 / 16 / cps)
  if (key === 'bprate' || key === 'lprate') return cps
  if (key === 'bpdepth') return controls.bprate ? 1 : 0
  return unset[key] ?? off ?? valueAt(controls[key]!, bar)
}

/** Whether a device's calls leave it out of the sound in a bar. */
export function isOffAt(item: Device, { controls }: Sound, bar: number) {
  const values = Object.entries(silence(item)) as [Parameter, number][]
  return isOn(item, controls) && values.length > 0
    && values.every(([key, off]) => (controls[key] ? valueAt(controls[key], bar) : unset[key] ?? off) === off)
}

/** The bars a device plays with one set of values, in order. A device with the same values throughout has one. */
export function stretches(item: Device, sound: Sound, length: number): Stretch[] {
  const { controls } = sound
  const used = followed(item).flatMap(c => controls[c.key]?.bars ? controls[c.key]! : [])
  const starts = Array.from({ length }, (_, bar) => bar)
    .filter(bar => !bar || used.some(arg => valueAt(arg, bar) !== valueAt(arg, bar - 1))
      || (item.sections && soundAt(sound, bar) !== soundAt(sound, bar - 1)))
  return starts.map((from, i) => ({ from, to: starts[i + 1] ?? length }))
}

export function stretchAt(item: Device, sound: Sound, length: number, bar: number): Stretch {
  return stretches(item, sound, length).find(({ from, to }) => bar >= from && bar < to) ?? { from: 0, to: length }
}

/** A list with one value everywhere is a plain number. */
function settled<T>(values: T[]): T | T[] {
  return values.every(value => value === values[0]) ? values[0] : values
}

/** The values of a call, or null when it plays what SuperDough plays without it. */
function tidied(key: Parameter, bars: number[]) {
  const { rest } = control(key)
  return rest !== undefined && bars.every(value => value === rest) ? null : settled(bars)
}

/** A dial's new value as it goes into the source: for the bars that sound alike, or for the whole song. */
export function scoped(key: Parameter, value: number, sound: Sound, { length, cps }: Song, bar: number): Value {
  const { controls } = sound
  const item = shownBy(key)
  if (!item || !followed(item).some(c => c.key === key)) return value
  const { from, to } = stretchAt(item, sound, length, bar)
  if (to - from >= length) return value
  const arg = controls[key]
  return settled(Array.from({ length }, (_, i) =>
    i >= from && i < to ? value : arg ? valueAt(arg, i) : missing(key, controls, i, cps)))
}

/**
 * The changes that give a device other values in some bars, or leave it out there when there are none. The other bars
 * sound as they did, so a call the track leaves out is written with the value it plays without it. Null removes a call.
 */
export function inBars(item: Device, sound: Sound, { length, cps }: Song, { from, to }: Stretch, values?: Preset) {
  const { controls } = sound
  const on = isOn(item, controls)
  const quiet = silence(item)
  const next = new Map<Parameter, number[]>()
  for (const c of followed(item)) {
    const arg = controls[c.key]
    const chosen = values ? values[c.key] ?? missing(c.key, controls, from, cps) : quiet[c.key]
    // Off needs only the values that silence the device. The others stay as they are.
    if (chosen === undefined && !arg) continue
    const before = (bar: number) => {
      if (arg) return valueAt(arg, bar)
      // A device that was off has no sound to keep, but a control it shares with the envelope does.
      return on || !item.owns.includes(c.key) ? missing(c.key, controls, bar, cps) : quiet[c.key] ?? chosen!
    }
    next.set(c.key, Array.from({ length }, (_, bar) => bar >= from && bar < to ? chosen ?? before(bar) : before(bar)))
  }
  const heard = Array.from({ length }, (_, bar) => Object.entries(quiet).some(([key, off]) => next.get(key as Parameter)?.[bar] !== off))
  // A device that is off in every bar leaves, as with its power button.
  if (!heard.includes(true)) return Object.fromEntries(item.owns.map(key => [key, null])) as Partial<Record<Parameter, null>>
  return Object.fromEntries([...next].map(([key, bars]) => [key, tidied(key, bars)])) as Partial<Record<Parameter, Value | null>>
}

/** The changes that make some bars sound as another bar does. */
export function likeBar(item: Device, { controls }: Sound, length: number, { from, to }: Stretch, like: number) {
  const next = new Map(followed(item).flatMap(({ key }): [Parameter, number[]][] => {
    const arg = controls[key]
    return arg?.bars ? [[key, Array.from({ length }, (_, bar) => valueAt(arg, bar >= from && bar < to ? like : bar))]] : []
  }))
  const quiet = Object.entries(silence(item)) as [Parameter, number][]
  const silent = quiet.length > 0 && next.size > 0 && Array.from({ length }, (_, bar) => bar).every(bar => quiet.every(([key, off]) =>
    (next.get(key)?.[bar] ?? (controls[key] ? valueAt(controls[key], bar) : unset[key] ?? off)) === off))
  // A device left with no bar to sound in leaves, as with its power button.
  if (silent) return Object.fromEntries(item.owns.map(key => [key, null])) as Partial<Record<Parameter, null>>
  return Object.fromEntries([...next].map(([key, bars]) => [key, tidied(key, bars)])) as Partial<Record<Parameter, Value | null>>
}

/** Whether one of Nova's modules shapes the sound of a bar, in a song where Nova changes. */
export function playsAt(part: Section, sound: Sound, bar: number) {
  const { controls } = sound
  return sectionOn(part, controls) && shapes(part, soundAt(sound, bar))
    && part.controls.some(({ key, off }) => off !== undefined && controls[key] && valueAt(controls[key], bar) !== off)
}

/** Nova's values in a bar, without the modules that leave no mark there. */
export function novaAt(item: Device, sound: Sound, bar: number): Partial<Record<Parameter, number>> {
  return Object.fromEntries(item.sections!.filter(part => playsAt(part, sound, bar)).flatMap(part => part.controls)
    .flatMap(({ key }) => sound.controls[key] ? [[key, valueAt(sound.controls[key], bar)]] : []))
}

/** What one of Nova's modules plays in some bars, or leaving it out there. The other bars sound as they did. */
function moduleInBars(part: Section, sound: Sound, { length, cps }: Song, { from, to }: Stretch, values?: Preset,
  sounds = Array.from({ length }, (_, bar) => soundAt(sound, bar))) {
  const { controls } = sound
  const on = sectionOn(part, controls)
  const next = part.controls.flatMap(({ key, off }) => {
    const arg = controls[key]
    const chosen = values ? values[key] ?? missing(key, controls, from, cps) : off
    if (chosen === undefined && !arg) return []
    const bars = sounds.map((name, bar) => {
      const before = arg ? valueAt(arg, bar) : on ? missing(key, controls, bar, cps) : off ?? chosen!
      // A sound that ignores the module takes the value beside it, which keeps the text short.
      return shapes(part, name) ? bar >= from && bar < to ? chosen ?? before : before : undefined
    })
    let last = bars.find(value => value !== undefined)
    return [{ key, off, bars: bars.map(value => last = value ?? last) }]
  })
  const heard = sounds.some((name, bar) => shapes(part, name) && next.some(({ off, bars }) => off !== undefined && bars[bar] !== off))
  return Object.fromEntries(next.map(({ key, bars }) => [key, heard ? settled(bars) : null])) as Partial<Record<Parameter, Value | null>>
}

/**
 * Prism's cutoff beside a change of Nova. A filter envelope or LFO needs one to move, so the bars that gain it take a
 * cutoff when theirs is open, and the bars that lose it open again unless the cutoff has been changed since.
 */
function cutoffInBars(item: Device, sound: Sound, length: number, { from, to }: Stretch, needed: boolean, value: number, brought: number) {
  const { lpf } = sound.controls
  const open = control('lpf').off!
  const inside = (bar: number) => bar >= from && bar < to
  const moving = item.sections!.filter(part => part.needs?.includes('lpf'))
  if (!lpf) return needed ? { lpf: settled(Array.from({ length }, (_, bar) => inside(bar) ? value : open)) } : {}
  if (!lpf.bars) return {}
  const bars = Array.from({ length }, (_, bar) => {
    const now = valueAt(lpf, bar)
    if (!inside(bar)) return now
    if (needed) return now === open ? value : now
    return now === brought && moving.some(part => playsAt(part, sound, bar)) ? open : now
  })
  return { lpf: bars.every(now => now === open) ? null : settled(bars) }
}

/** The changes that switch one of Nova's modules on with some values in some bars, or off when there are none. */
export function partInBars(item: Device, part: Section, sound: Sound, song: Song, range: Stretch, cutoff: number, values?: Preset) {
  return {
    ...moduleInBars(part, sound, song, range, values),
    ...values && part.needs?.includes('lpf') ? cutoffInBars(item, sound, song.length, range, true, cutoff, cutoff) : {},
  } as Partial<Record<Parameter, Value | null>>
}

/** The changes that give Nova another preset in some bars: the sound of every bar, and the calls of its modules. */
export function novaInBars(item: Device, sound: Sound, song: Song, range: Stretch, preset: Preset, cutoff: number) {
  const sounds = Array.from({ length: song.length }, (_, bar) =>
    bar >= range.from && bar < range.to ? preset.sound ?? soundAt(sound, bar) : soundAt(sound, bar))
  const used = item.sections!.filter(part => part.controls.some(c => preset[c.key] !== undefined))
  const controls: Partial<Record<Parameter, Value | null>> = Object.assign({}, ...item.sections!.map(part =>
    moduleInBars(part, sound, song, range, used.includes(part) ? preset : undefined, sounds)),
  cutoffInBars(item, sound, song.length, range, used.some(part => part.needs?.includes('lpf')), cutoff, cutoff))
  return { controls, sound: settled(sounds) }
}

/** The changes that make Nova play some bars as it plays another. */
export function novaLikeBar(item: Device, sound: Sound, length: number, range: Stretch, like: number, cutoff: number) {
  const { controls } = sound
  const from = (bar: number) => bar >= range.from && bar < range.to ? like : bar
  const every = Array.from({ length }, (_, bar) => bar)
  const next: Partial<Record<Parameter, Value | null>> = likeBar(item, sound, length, range, like)
  for (const part of item.sections!) {
    // A module that no bar plays any more leaves with the change that brought it.
    const changed = sound.sounds || part.controls.some(c => controls[c.key]?.bars)
    if (changed && !every.some(bar => playsAt(part, sound, from(bar)))) {
      for (const { key } of part.controls) if (controls[key]) next[key] = null
    }
  }
  const needed = item.sections!.some(part => part.needs?.includes('lpf') && playsAt(part, sound, like))
  if (controls.lpf) {
    Object.assign(next, cutoffInBars(item, sound, length, range, needed, valueAt(controls.lpf, like), cutoff))
  }
  return { controls: next, sound: settled(every.map(bar => soundAt(sound, from(bar)))) }
}

/** A control's values in the bars of a project with another length. New bars go on as the last one did. */
export function resized<T>(bars: readonly T[], before: number, after: number) {
  const all = Array.from({ length: before }, (_, i) => bars[i % bars.length])
  return Array.from({ length: Math.min(after, maxBars) }, (_, i) => all[Math.min(i, before - 1)])
}
