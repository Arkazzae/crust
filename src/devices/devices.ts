import { synths, type Parameter } from '../project/read.ts'
import { isOwnName } from '../project/samples.ts'
import { sampleSounds } from '../project/sounds.ts'
import { control, type Control } from './controls.ts'

export type DeviceId = 'nova' | 'aura' | 'prism' | 'rust' | 'orbit' | 'halo' | 'sway' | 'tide' | 'press' | 'pump'
export type Sound = (typeof synths)[number]

/** Values by control name. A Nova preset also names the sound, a synth or a sampled instrument. */
export type Preset = Partial<Record<Parameter, number>> & { sound?: string }

export interface Section {
  id: string
  name: string
  controls: Control[]
  /** The sounds this module shapes, synths or sampled instruments. It stays visible while its calls are present. */
  sounds: readonly string[]
  /** Calls the module needs from another device, such as Prism's cutoff for a filter envelope. */
  needs?: Parameter[]
  /** Values for switching the module on. */
  start: number[]
}

export interface Device {
  id: DeviceId
  name: string
  kind: string
  color: string
  /** SVG content for a 34 × 24 view box. */
  mark: string
  controls: Control[]
  /** Calls that switch the device on. Shared calls such as release stay when it is off. */
  owns: Parameter[]
  /** Controls a preset leaves as they are, such as the track Pump lowers. */
  keeps?: Parameter[]
  /** The first preset is the starting sound. */
  presets: Record<string, Preset>
  /** Headings for the preset menu, in menu order. Without them the menu follows the presets. */
  groups?: { name: string, presets: string[] }[]
  /** Nova only: modules that switch on and off on their own. The device itself is always on and owns .s(). */
  sections?: Section[]
}

function device(id: DeviceId, name: string, kind: string, color: string, mark: string,
  keys: Parameter[], owns: Parameter[], presets: Record<string, number[]>,
  labels: Partial<Record<Parameter, string>> = {}): Device {
  const controls = keys.map(key => ({ ...control(key), label: labels[key] ?? control(key).label }))
  const named = Object.fromEntries(Object.entries(presets).map(([preset, values]) => {
    if (values.length !== controls.length) throw new Error(`Check the ${name} presets.`)
    return [preset, Object.fromEntries(keys.map((key, i) => [key, values[i]]))]
  }))
  return { id, name, kind, color, mark, controls, owns, presets: named }
}

export const soundNames: Record<Sound, string> = {
  triangle: 'Triangle', sine: 'Sine', sawtooth: 'Sawtooth', square: 'Square', supersaw: 'Supersaw', pulse: 'Pulse',
  white: 'White noise', pink: 'Pink noise', brown: 'Brown noise', sbd: 'Kick drum',
}

const pitched: Sound[] = ['sine', 'triangle', 'sawtooth', 'square', 'supersaw', 'pulse']
// SuperDough's sampler follows the pitch envelope, and its filter takes the envelope and LFO like a synth's.
const sampled = sampleSounds.map(sample => sample.name)

/** Whether a module shapes a sound. An own sample plays through SuperDough's sampler like a sampled instrument. */
export function shapes(part: Section, synth: string) {
  return part.sounds.includes(synth) || (isOwnName(synth) && part.sounds.some(name => sampled.includes(name)))
}

function section(id: string, name: string, keys: Parameter[], start: number[], sounds: readonly string[],
  needs?: Parameter[]): Section {
  return { id, name, controls: keys.map(control), start, sounds, needs }
}

export const novaSections: Section[] = [
  section('unison', 'Unison', ['unison', 'detune', 'spread'], [5, 0.18, 0.6], ['supersaw']),
  section('pulse', 'Pulse', ['pw', 'pwrate', 'pwsweep'], [0.5, 0.5, 0.3], ['pulse']),
  section('fm', 'FM', ['fm', 'fmh', 'fmdecay'], [2, 2, 0.4], pitched),
  section('filter', 'Filter envelope', ['lpenv', 'lpattack', 'lpdecay'], [3, 0.01, 0.3], [...synths, ...sampled], ['lpf']),
  section('pitch', 'Pitch envelope', ['penv', 'pattack', 'pdecay'], [12, 0.001, 0.08], [...pitched, 'sbd', ...sampled]),
  section('lfo', 'Filter LFO', ['lprate', 'lpdepth'], [2, 0.5], [...synths, ...sampled], ['lpf']),
]

/** The track's sound itself. */
export const nova: Device = {
  id: 'nova', name: 'Nova', kind: 'Synth', color: '#ffcf5a',
  mark: '<circle cx="17" cy="12" r="4"/><path d="M17 1v6M17 17v6M5 12h6M23 12h6M9 4l4 4M25 20l-4-4M9 20l4-4M25 4l-4 4"/>',
  controls: novaSections.flatMap(item => item.controls),
  owns: [],
  sections: novaSections,
  // Every Nova preset sets the sound and its modules. Modules a preset leaves out switch off.
  presets: {
    'Init': { sound: 'sawtooth' },
    'Hyper saw': { sound: 'supersaw', unison: 7, detune: 0.32, spread: 0.85, lpenv: 2.5, lpattack: 0.01, lpdecay: 0.45 },
    'Glass FM': { sound: 'sine', fm: 3.5, fmh: 3.5, fmdecay: 0.6 },
    'Velvet pulse': { sound: 'pulse', pw: 0.32, pwrate: 0.35, pwsweep: 0.22, lprate: 0.4, lpdepth: 0.25 },
    'Laser': { sound: 'square', penv: 24, pattack: 0.001, pdecay: 0.09 },
    'Wobble': { sound: 'sawtooth', lpenv: 1.5, lpattack: 0.002, lpdecay: 0.2, lprate: 3, lpdepth: 0.7 },
    'Breath': { sound: 'pink', lpenv: 3, lpattack: 0.18, lpdecay: 0.5 },
    'Acid bass': { sound: 'sawtooth', lpenv: 4, lpattack: 0.005, lpdecay: 0.18 },
    'Reese': { sound: 'supersaw', unison: 3, detune: 0.12, spread: 0.2 },
    'FM bass': { sound: 'sine', fm: 2, fmh: 1, fmdecay: 0.25 },
    'Bright lead': { sound: 'sawtooth', lpenv: 2, lpattack: 0.02, lpdecay: 0.6 },
    'Wide pad': { sound: 'supersaw', unison: 9, detune: 0.45, spread: 1, lprate: 0.2, lpdepth: 0.3 },
    'Tine': { sound: 'sine', fm: 1.5, fmh: 7, fmdecay: 0.3 },
    'Pluck': { sound: 'triangle', lpenv: 3, lpattack: 0.001, lpdecay: 0.12 },
    'Tom': { sound: 'sine', penv: 12, pattack: 0.001, pdecay: 0.15 },
    'Zap': { sound: 'square', penv: -24, pattack: 0.001, pdecay: 0.05 },
    'Riser': { sound: 'white', lpenv: 6, lpattack: 1.5, lpdecay: 2 },
  },
  groups: [
    { name: 'Start', presets: ['Init'] },
    { name: 'Bass', presets: ['Wobble', 'Acid bass', 'Reese', 'FM bass'] },
    { name: 'Lead', presets: ['Hyper saw', 'Bright lead'] },
    { name: 'Keys and plucks', presets: ['Glass FM', 'Tine', 'Pluck'] },
    { name: 'Pads', presets: ['Velvet pulse', 'Wide pad', 'Breath'] },
    { name: 'Drums and effects', presets: ['Laser', 'Zap', 'Tom', 'Riser'] },
  ],
}

// Every device writes ordinary Strudel controls. The first four presets of Aura, Prism and Rust and the first three
// of Orbit come from Crust 03. New presets go at the end, because the first one is each device's starting sound.
export const devices: Device[] = [
  nova,
  // A preset without .delayfeedback() or .roomsize() plays what SuperDough does on its own: half back, two seconds.
  {
    id: 'aura', name: 'Aura', kind: 'Echo and space', color: '#ff9258',
    mark: [10, 17, 24].map(x => `<ellipse cx="${x}" cy="12" rx="8" ry="11" transform="rotate(25 ${x} 12)"/>`).join(''),
    controls: (['delay', 'delaytime', 'delayfeedback', 'room', 'roomsize'] as const).map(control),
    owns: ['delay', 'delaytime', 'delayfeedback', 'room', 'roomsize'],
    presets: {
      'Night tunnel': { delay: 0.29, delaytime: 0.37, room: 0.49 },
      'Small room': { delay: 0.045, delaytime: 0.11, room: 0.14 },
      'Wide hall': { delay: 0.13, delaytime: 0.56, room: 0.73 },
      'Tape echo': { delay: 0.42, delaytime: 0.235, room: 0.19 },
      'Slapback': { delay: 0.3, delaytime: 0.09, room: 0.08 },
      'Dub echo': { delay: 0.6, delaytime: 0.5, room: 0.45 },
      'Cathedral': { delay: 0.08, delaytime: 0.6, room: 0.92 },
      'Ambient wash': { delay: 0.22, delaytime: 0.7, room: 0.85 },
      'Tiled booth': { delay: 0.05, delaytime: 0.07, room: 0.45, roomsize: 0.4 },
      'Endless hall': { delay: 0.1, delaytime: 0.6, room: 0.8, roomsize: 8 },
      'Single repeat': { delay: 0.5, delaytime: 0.3, delayfeedback: 0.05, room: 0.12 },
      'Long trail': { delay: 0.45, delaytime: 0.36, delayfeedback: 0.82, room: 0.3, roomsize: 4 },
    },
  },
  device('prism', 'Prism', 'Filter', '#ba9bff',
    [0, 7, 14].map(x => `<path d="M${x + 1} 21l9 -19 9 19Z"/>`).join(''),
    ['lpf', 'lpq', 'hpf'], ['lpf', 'lpq', 'hpf'], {
      'Soft glass': [3400, 2.2, 90],
      'Underwater': [670, 3, 36],
      'Telephone': [2700, 5.6, 650],
      'Open air': [13500, 0.8, 48],
      'Dark velvet': [1200, 1, 40],
      'Acid squelch': [900, 9.5, 30],
      'Bright lift': [12000, 1.2, 250],
      'Muffled': [450, 0.8, 20],
    }),
  device('rust', 'Rust', 'Saturation', '#71dbbe',
    [0, 8, 16].map(x => `<path d="M${x + 1} 20l5 -16h11l-5 16Z"/>`).join(''),
    ['distort', 'crush', 'postgain'], ['distort', 'crush', 'postgain'], {
      'Warm tape': [0.12, 13, 0.83],
      'Soft dust': [0.068, 10, 0.78],
      'Arcade': [0.17, 6, 0.58],
      'Overdrive': [0.63, 11, 0.5],
      'Fuzz': [0.85, 16, 0.4],
      'Bitcrush': [0.05, 4, 0.7],
      'Crunch': [0.35, 12, 0.6],
      'Gentle warmth': [0.04, 16, 0.95],
    }),
  device('orbit', 'Orbit', 'Vibrato', '#78bbff',
    [-40, 0, 40].map(n => `<ellipse cx="17" cy="12" rx="15" ry="5" transform="rotate(${n} 17 12)"/>`).join(''),
    ['vib', 'vibmod', 'release'], ['vib', 'vibmod'], {
      'Slow drift': [2, 0.13, 0.43],
      'Glass bell': [5, 0.2, 0.87],
      'Slow tide': [0.55, 0.7, 0.5],
      'Singer': [5.5, 0.3, 0.6],
      'Warped tape': [0.8, 0.25, 0.5],
      'Fast shimmer': [9, 0.08, 0.3],
      'Seasick': [1.2, 0.6, 1.2],
      'Light chorus': [3.5, 0.05, 0.5],
    }, { release: 'Tail' }),
  device('halo', 'Halo', 'Phaser', '#ff8fc8',
    '<path d="M2 12c4-9 8-9 10 0s6 9 10 0 8-9 10 0"/><path d="M2 12c4 6 8 6 10 0s6-6 10 0 8 6 10 0"/>',
    ['phaser', 'phaserdepth', 'phasercenter'], ['phaser', 'phaserdepth', 'phasercenter'], {
      'Slow swirl': [0.25, 0.6, 1000],
      'Jet': [0.12, 0.9, 2400],
      'Shimmer': [3.5, 0.4, 3200],
      'Vintage phase': [0.6, 0.5, 800],
      'Deep sweep': [0.08, 1, 600],
      'Flutter': [6, 0.35, 2000],
      'Breathing': [0.4, 0.75, 1500],
      'Bright ripple': [1.5, 0.45, 4500],
    }),
  device('sway', 'Sway', 'Auto-wah', '#a4e05c',
    '<path d="M2 20c6 0 6-16 11-16s5 16 11 16"/><path d="M11 20c6 0 6-16 11-16s4 9 10 14"/>',
    ['bpf', 'bpq', 'bprate', 'bpdepth'], ['bpf', 'bpq', 'bprate', 'bpdepth'], {
      'Slow wah': [700, 1.5, 0.5, 1.2],
      'Funk wah': [900, 2.5, 4, 1.4],
      'Pocket radio': [1400, 1, 0.1, 0],
      'Talking': [650, 4.5, 2, 1.2],
      'Submarine': [280, 2, 0.2, 0.9],
      'Night drive': [450, 0.8, 0.12, 1.3],
      'Insect': [2400, 3, 9, 1],
      'Thin air': [2800, 0.6, 0.15, 0.8],
    }),
  device('tide', 'Tide', 'Tremolo', '#64d6ff',
    '<path d="M1 12h4l3-8 4 16 4-16 4 16 4-16 3 8h6"/>',
    ['tremolo', 'tremolodepth'], ['tremolo', 'tremolodepth'], {
      'Gentle swell': [2, 0.35],
      'Helicopter': [9, 0.95],
      'Slow pulse': [0.5, 0.7],
      'Surf amp': [5, 0.6],
      'Shiver': [12, 0.3],
      'Chop': [8, 1],
      'Heartbeat': [1.2, 0.8],
      'Waver': [3.5, 0.2],
    }),
  device('press', 'Press', 'Compressor', '#c7d86b',
    '<path d="M3 21L14 10c3-3 9-4 17-4"/><path d="M3 4v17h28"/>',
    ['compressor', 'compressorRatio', 'compressorRelease'], ['compressor', 'compressorRatio', 'compressorRelease'], {
      'Glue': [-12, 3, 0.2],
      'Punch': [-20, 6, 0.08],
      'Squash': [-32, 12, 0.05],
      'Gentle level': [-8, 2, 0.3],
      'Vocal': [-18, 4, 0.15],
      'Drum smash': [-28, 8, 0.06],
      'Brickwall': [-6, 20, 0.05],
      'Slow bus': [-15, 2.5, 0.6],
    }),
  // Pump lowers the tracks on another orbit each time this track plays, as a sidechain does.
  // Its presets shape the dip and leave the target alone.
  {
    id: 'pump', name: 'Pump', kind: 'Sidechain', color: '#ff7070',
    mark: '<path d="M1 4v16M1 4c4 0 5 16 10 16M11 4v16M11 4c4 0 5 16 10 16M21 4v16M21 4c4 0 5 16 10 16"/>',
    controls: (['duckorbit', 'duckdepth', 'duckonset', 'duckattack'] as const).map(control),
    owns: ['duckorbit', 'duckdepth', 'duckonset', 'duckattack'],
    keeps: ['duckorbit'],
    presets: {
      'Classic pump': { duckdepth: 0.8, duckonset: 0.005, duckattack: 0.25 },
      'Gentle duck': { duckdepth: 0.45, duckonset: 0.01, duckattack: 0.4 },
      'Hard pump': { duckdepth: 1, duckonset: 0.002, duckattack: 0.18 },
      'Long breath': { duckdepth: 0.7, duckonset: 0.02, duckattack: 0.7 },
      'Subtle': { duckdepth: 0.3, duckonset: 0.01, duckattack: 0.2 },
      'Choppy': { duckdepth: 1, duckonset: 0.001, duckattack: 0.08 },
      'Slow swell': { duckdepth: 0.9, duckonset: 0.03, duckattack: 0.9 },
      'Tight': { duckdepth: 0.6, duckonset: 0.002, duckattack: 0.12 },
    },
  },
]

/** The device a control switches on. Shared controls such as release belong to no device. */
export function deviceOf(key: Parameter) {
  return devices.find(item => item.owns.includes(key) || item.sections?.some(part => part.controls.some(c => c.key === key)))
}

/** Nova is the sound itself, so it is always on. */
export function isOn(item: Device, controls: Partial<Record<Parameter, unknown>>) {
  return item.id === 'nova' || item.owns.some(key => controls[key] !== undefined)
}

export function sectionOn(part: Section, controls: Partial<Record<Parameter, unknown>>) {
  return part.controls.some(c => controls[c.key] !== undefined)
}

/** A preset someone saved in this browser. */
export type UserPreset = { device: DeviceId, name: string, values: Preset }

const saved = new Map<DeviceId, Record<string, Preset>>()
let version = 0

/** Changes whenever the saved presets change, so menus know to rebuild. */
export function presetVersion() {
  return version
}

/** Replace the saved presets, for example after reading them from storage or a file. */
export function setUserPresets(list: readonly UserPreset[]) {
  version++
  saved.clear()
  for (const { device, name, values } of list) saved.set(device, { ...saved.get(device), [name]: values })
}

export function userPresets(): UserPreset[] {
  return devices.flatMap(item => Object.entries(saved.get(item.id) ?? {}).map(([name, values]) => ({ device: item.id, name, values })))
}

export function isUserPreset(item: Device, name: string) {
  return !!saved.get(item.id)?.[name]
}

/** Built-in presets first, then the ones saved in this browser. */
export function presetsOf(item: Device): Record<string, Preset> {
  return { ...item.presets, ...saved.get(item.id) }
}

/** Built-in presets in menu order, then the saved ones. The arrows and keys step through this list. */
export function presetNames(item: Device) {
  const builtIn = item.groups?.flatMap(group => group.presets) ?? Object.keys(item.presets)
  return [...builtIn, ...Object.keys(saved.get(item.id) ?? {})]
}

/** The preset one step from the current one, wrapping around. From Custom, forward starts at the first. */
export function stepPreset(item: Device, current: string | undefined, direction: 1 | -1) {
  const names = presetNames(item)
  const at = current === undefined ? -1 : names.indexOf(current)
  if (at < 0) return direction > 0 ? names[0] : names.at(-1)!
  return names[(at + direction + names.length) % names.length]
}

/** Whether a track's values match a preset. A Nova preset must also match the sound and its switched-off modules. */
export function matchesPreset(item: Device, name: string, values: Partial<Record<Parameter, number>>, sound?: string) {
  const preset = presetsOf(item)[name]
  if (!preset || (preset.sound !== undefined && preset.sound !== sound)) return false
  return item.controls.every(c => item.keeps?.includes(c.key) || (preset[c.key] ?? c.rest) === (values[c.key] ?? c.rest))
}

/**
 * The preset matching a track's values, if any. The one applied last wins when two presets hold the same values,
 * so stepping never jumps back to an earlier twin.
 */
export function presetOf(item: Device, values: Partial<Record<Parameter, number>>, sound?: string, applied?: string) {
  if (applied !== undefined && matchesPreset(item, applied, values, sound)) return applied
  return presetNames(item).find(name => matchesPreset(item, name, values, sound))
}

/** Values without the ones SuperDough plays anyway, as a preset or a device that is switched on writes them. */
export function spoken(item: Device, values: Partial<Record<Parameter, number>>): Partial<Record<Parameter, number>> {
  return Object.fromEntries(item.controls.filter(c => values[c.key] !== undefined && values[c.key] !== c.rest)
    .map(c => [c.key, values[c.key]]))
}

/** The changes that apply a preset. Controls a preset leaves out are removed. Kept controls stay as they are. */
export function presetChanges(item: Device, name: string): Partial<Record<Parameter, number | null>> {
  const preset = presetsOf(item)[name]
  return Object.fromEntries(item.controls.filter(c => !item.keeps?.includes(c.key)).map(c => [c.key, preset[c.key] ?? null]))
}
