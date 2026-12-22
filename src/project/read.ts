import { parse, type CallExpression, type Expression } from 'acorn'
import { isOwnName } from './samples.ts'
import { sampleOf } from './sounds.ts'

/** A project's length in bars when no track sets one. */
export const defaultBars = 8
/** Positions per bar on the ruler, for cues and seeking. Tracks may use a finer grid. */
export const ticks = 16
/** Bars a project can have. */
export const maxBars = 32
/** The slowest and the fastest tempo, in beats a minute. A bar has four beats. */
export const tempoRange = [45, 200] as const
// Sized for eight tracks of 32 bars with 32 steps, every step a four-note chord.
export const limits = { source: 240_000, notes: 20_000, velocity: 8_000, cost: 4096, events: 4096 }
export const synths = ['sbd', 'sine', 'triangle', 'sawtooth', 'square', 'supersaw', 'pulse', 'white', 'pink', 'brown'] as const
/** A sound .s() can name: a local synth, a sampled instrument, or a name free for an own sample. */
export function isSound(name: string) {
  return (synths as readonly string[]).includes(name) || !!sampleOf(name) || isOwnName(name)
}

export const ranges = {
  attack: [0, 2], decay: [0, 2], sustain: [0, 1], release: [0, 3],
  gain: [0, 1.5], pan: [0, 1], orbit: [0, 15],
  lpf: [20, 20000], lpq: [0, 18], hpf: [10, 16000],
  room: [0, 1], roomsize: [0.1, 10], delay: [0, 0.9], delaytime: [0, 1], delayfeedback: [0, 0.98],
  distort: [0, 1], crush: [1, 16], postgain: [0, 1.5],
  vib: [0, 16], vibmod: [0, 1], fast: [0.25, 4], slow: [0.25, 4],
  // Nova, the synth device
  unison: [1, 16], detune: [0, 12], spread: [0, 1],
  pw: [0, 1], pwrate: [0, 20], pwsweep: [0, 1],
  fm: [0, 64], fmh: [0, 16], fmdecay: [0, 4],
  lpenv: [-10, 10], lpattack: [0, 4], lpdecay: [0, 4], lprate: [0, 40], lpdepth: [0, 4],
  penv: [-48, 48], pattack: [0, 4], pdecay: [0, 4],
  // Halo, Tide and Press
  phaser: [0, 20], phaserdepth: [0, 1], phasercenter: [20, 16000],
  tremolo: [0, 40], tremolodepth: [0, 1],
  compressor: [-60, 0], compressorRatio: [1, 20], compressorRelease: [0, 1],
  // Sway, a band-pass filter that an LFO moves
  bpf: [20, 16000], bpq: [0, 18], bprate: [0, 40], bpdepth: [0, 4],
  // Pump: this track lowers another orbit each time it plays
  duckorbit: [0, 15], duckdepth: [0, 1], duckonset: [0, 0.5], duckattack: [0, 2],
  // A sample: where it starts and ends, as a share of the recording, and its speed, which sets the base note
  begin: [0, 1], end: [0, 1], speed: [0.01, 16],
} as const

/** Controls that take whole numbers. */
export const integers: readonly Parameter[] = ['orbit', 'crush', 'unison', 'duckorbit']

/** Controls that can change from bar to bar, as .lpf("<3400@4 1200@4>") does. Presets set these. */
export const perBar: readonly Parameter[] = [
  'delay', 'delaytime', 'delayfeedback', 'room', 'roomsize', 'lpf', 'lpq', 'hpf', 'distort', 'crush', 'postgain',
  'vib', 'vibmod', 'release', 'phaser', 'phaserdepth', 'phasercenter', 'tremolo', 'tremolodepth',
  'compressor', 'compressorRatio', 'compressorRelease', 'bpf', 'bpq', 'bprate', 'bpdepth',
  'duckdepth', 'duckonset', 'duckattack',
  'unison', 'detune', 'spread', 'pw', 'pwrate', 'pwsweep', 'fm', 'fmh', 'fmdecay',
  'lpenv', 'lpattack', 'lpdecay', 'lprate', 'lpdepth', 'penv', 'pattack', 'pdecay',
]
/** Sounds that can take turns from bar to bar. The kick has a pitch of its own, and a sampled instrument stays for the song. */
export const turns: readonly string[] = synths.filter(name => name !== 'sbd')

export type Parameter = keyof typeof ranges
export type Span = { start: number, end: number }
/**
 * A literal argument and its whole `.key(value)` call, from the dot to the closing parenthesis. One that changes from
 * bar to bar has a value for each bar, played over and over, and `value` is the first.
 */
export type Argument = Span & { value: number, bars?: number[], call: Span }
/** A quoted pattern argument and its whole call. */
export type Quoted = { text: string, literal: Span, call: Span }
export type Track = Span & {
  name: string
  notes: string
  literal: Span
  /** Where the note() call ends, which is where a .velocity() call goes. */
  head: number
  /** The .velocity() pattern right after note(), from 0 to 1 for each note. */
  velocity?: Quoted
  synth: string
  /** The sound of each bar, played over and over, when it changes along the song. `synth` is the first. */
  sounds?: string[]
  /** The quoted argument of .s(). */
  sound: Span
  controls: Partial<Record<Parameter, Argument>>
}

export class SourceError extends Error {
  start: number
  end: number

  constructor(message: string, range: Span) {
    super(message)
    this.start = range.start
    this.end = range.end
  }
}

function check(ok: unknown, node: Span, message: string): asserts ok {
  if (!ok) throw new SourceError(message, node)
}

function parameter(key: string): key is Parameter {
  return Object.hasOwn(ranges, key)
}

function isCall(node: Expression | undefined, name: string): node is CallExpression {
  return node?.type === 'CallExpression' && !node.optional &&
    node.callee.type === 'Identifier' && node.callee.name === name
}

// Bound work before passing any string to mini. Only literal pitches, rests,
// simple groups and small repetitions are part of this editor's vocabulary.
function checkNotes(notes: string, literal: Span) {
  check(notes.length > 0 && notes.length <= limits.notes, literal, 'Use 1 to 20,000 characters in note().')
  const stack: { close: string, cost: number }[] = []
  let cost = 0
  let repeatable = false
  let last = ''
  const token = /\s+|[a-g][#b]?[0-8]|~|_|[<>[\],]|[*!/][1-8](?!\d)|./igy
  for (const match of notes.matchAll(token)) {
    const text = match[0]
    const start = literal.start + 1 + match.index
    const here = { start, end: start + text.length }
    if (!text.trim()) continue
    if (text === '[' || text === '<') {
      check(stack.length < 6, here, 'Use at most six nested groups.')
      stack.push({ close: text === '[' ? ']' : '>', cost })
      cost = 0
    } else if (text === ']' || text === '>') {
      const group = stack.pop()
      check(group && group.close === text && cost, here, 'Check the brackets and notes in this group.')
      cost += group.cost
    } else if (text === ',') {
      check(cost, here, 'Expected a note before the comma.')
    } else if (text === '_') {
      // Mini reads a hold only after a step in the same group.
      check(cost && last !== ',', here, 'A hold (_) continues the note before it in the same group.')
    } else if (/^[*!/]/.test(text)) {
      check(repeatable && text.length === 2, here, 'Use a single repeat or speed factor from 1 to 8.')
      // Charge the whole group conservatively, even for a single repeated step.
      if (text[0] !== '/') cost *= Number(text[1])
    } else {
      check(text === '~' || text.length >= 2, here, 'Use a pitch with an octave, a rest (~) or a note group.')
      cost++
    }
    check(cost <= limits.cost, here, 'Simplify the pattern or use fewer repeats.')
    repeatable = text === ']' || text === '>' || /^[a-g~]/i.test(text)
    last = text
  }
  check(!stack.length && cost, literal, 'Check the notes and close all pattern brackets.')
}

/** The value of a velocity step, or undefined when the text is not a number from 0 to 1. */
export function level(text: string) {
  return /^(\d+(\.\d+)?|\.\d+)$/.test(text) && Number(text) <= 1 ? Number(text) : undefined
}

// Velocity reaches mini as well. It takes only numbers, rests and groups,
// because a chord or a repeat in it would add or drop notes.
function checkVelocity(text: string, literal: Span) {
  check(text.length > 0 && text.length <= limits.velocity, literal, 'Use 1 to 8,000 characters in velocity().')
  const stack: { close: string, filled: boolean }[] = []
  let filled = false
  const token = /\s+|\d+(?:\.\d+)?|\.\d+|~|[<>[\]]|./gy
  for (const match of text.matchAll(token)) {
    const value = match[0]
    const start = literal.start + 1 + match.index
    const here = { start, end: start + value.length }
    if (!value.trim()) continue
    if (value === '[' || value === '<') {
      check(stack.length < 6, here, 'Use at most six nested groups.')
      stack.push({ close: value === '[' ? ']' : '>', filled })
      filled = false
    } else if (value === ']' || value === '>') {
      const group = stack.pop()
      check(group && group.close === value && filled, here, 'Check the brackets and values in this group.')
      filled = true
    } else {
      check(value === '~' || level(value) !== undefined, here, 'Use velocities from 0 to 1, rests (~) and groups.')
      filled = true
    }
  }
  check(!stack.length && filled, literal, 'Check the velocities and close all pattern brackets.')
}

// Values for whole bars, such as "<3400@4 1200@4>". Mini plays one step of <…> in each cycle, and @4 or !4 keeps a
// step for four.
function barSteps(text: string, literal: Span, whole: string, one: string, valid: (step: string) => boolean) {
  const inner = /^\s*<([^<>]+)>\s*$/.exec(text)?.[1]
  check(inner !== undefined && inner.trim(), literal, whole)
  const from = literal.start + 1 + text.indexOf('<') + 1
  const bars: string[] = []
  for (const match of inner.matchAll(/\S+/g)) {
    const here = { start: from + match.index, end: from + match.index + match[0].length }
    const [, step, held] = /^([^@!]+)(?:[@!]([1-9]\d?))?$/.exec(match[0]) ?? []
    check(step !== undefined && valid(step), here, one)
    const count = Number(held ?? 1)
    check(bars.length + count <= maxBars, here, `Use values for up to ${maxBars} bars.`)
    for (let i = 0; i < count; i++) bars.push(step)
  }
  return bars
}

/** The sound a track plays in a bar, counted from 0. */
export function soundAt(track: Pick<Track, 'synth' | 'sounds'>, bar: number) {
  return track.sounds ? track.sounds[bar % track.sounds.length] : track.synth
}

/** What a control plays in a bar, counted from 0. */
export function valueAt(arg: Pick<Argument, 'value' | 'bars'>, bar: number) {
  return arg.bars ? arg.bars[bar % arg.bars.length] : arg.value
}

// The next token after any whitespace or comments, such as the dot of a member call.
export function skipTrivia(source: string, from: number) {
  let i = from
  while (i < source.length) {
    if (/\s/.test(source[i])) i++
    else if (source.startsWith('//', i)) i = source.indexOf('\n', i) < 0 ? source.length : source.indexOf('\n', i)
    else if (source.startsWith('/*', i)) i = source.indexOf('*/', i) + 2
    else break
  }
  return i
}

function track(source: string, expr: Expression, name: string): Track {
  const controls: Track['controls'] = {}
  let synth = ''
  let sounds: string[] | undefined
  let sound: Span = { start: 0, end: 0 }
  let velocity: Quoted | undefined
  let node = expr
  while (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const member = node.callee
    const arg = node.arguments[0]
    check(!node.optional && !member.computed && !member.optional && member.property.type === 'Identifier'
      && member.object.type !== 'Super', member.property, 'Use a direct control call such as .lpf(1200).')
    const key = member.property.name
    // A negative number such as .penv(-12) is a minus sign before a numeric literal.
    const negative = arg?.type === 'UnaryExpression' && arg.operator === '-' && arg.argument.type === 'Literal'
      && typeof arg.argument.value === 'number'
    check(node.arguments.length === 1 && (arg.type === 'Literal' || negative), arg ?? member.property,
      `Use a single literal value in .${key}().`)
    const value = negative ? -(arg.argument as { value: number }).value : (arg as { value: unknown }).value
    if (key === 's' && !synth && typeof value === 'string' && value.includes('<') && arg.type === 'Literal' && !arg.raw?.includes('\\')) {
      sounds = barSteps(value, arg, 'Use one sound in .s(), or a sound for each bar such as "<sine@4 square@4>".',
        `Use a local synth for each bar: ${turns.join(', ')}. The kick and sampled instruments play the whole song.`,
        name => turns.includes(name))
      synth = sounds[0]
      sound = { start: arg.start, end: arg.end }
    } else if (key === 's') {
      check(!synth && typeof value === 'string' && isSound(value), arg,
        `Choose one sound with .s(): a local synth such as ${synths.join(', ')}, a sampled instrument such as piano or bassdrum1, or a name for your own sample.`)
      synth = value
      sound = { start: arg.start, end: arg.end }
    } else if (key === 'velocity') {
      check(isCall(member.object, 'note'), member.property, 'Put .velocity("…") right after note("…").')
      check(arg.type === 'Literal' && typeof arg.value === 'string' && !arg.raw?.includes('\\'), arg,
        'Use a quoted velocity pattern such as .velocity("<[1 ~ 0.5 ~]>").')
      checkVelocity(arg.value, arg)
      velocity = {
        text: arg.value, literal: { start: arg.start, end: arg.end },
        call: { start: skipTrivia(source, member.object.end), end: node.end },
      }
    } else {
      check(parameter(key), member.property, `Studio cannot play .${key}() yet.`)
      check(!controls[key], member.property, `Use .${key}() only once per track.`)
      const [min, max] = ranges[key]
      const integer = integers.includes(key)
      const literal = arg.type === 'Literal' && typeof arg.value === 'string' && !arg.raw?.includes('\\') ? arg.value : undefined
      const bars = literal !== undefined && perBar.includes(key) ? barSteps(literal, arg,
        `Use a number in .${key}(), or a value for each bar such as "<1@4 2@4>".`,
        'Use a number for each bar, or a number held for several bars such as 1200@4.',
        step => /^-?(\d+(\.\d+)?|\.\d+)$/.test(step)).map(Number) : undefined
      check((bars ?? [value]).every(value => typeof value === 'number' && value >= min && value <= max && (!integer || Number.isInteger(value))),
        arg, `.${key}() needs ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`)
      controls[key] = {
        value: bars ? bars[0] : value as number, ...bars && { bars },
        start: arg.start, end: arg.end, call: { start: skipTrivia(source, member.object.end), end: node.end },
      }
    }
    node = member.object
  }
  check(isCall(node, 'note') && node.arguments.length === 1, node, 'Use a note("…").s("…") track.')
  check(synth, node, 'Choose a local synth with .s("…").')
  const arg = node.arguments[0]
  check(arg.type === 'Literal' && typeof arg.value === 'string' && !arg.raw?.includes('\\'), arg,
    'Use a plain quoted note pattern.')
  const literal = { start: arg.start, end: arg.end }
  checkNotes(arg.value, literal)
  // .fast() and .slow() would change the speed of the values along with the notes.
  const paced = controls.fast ?? controls.slow
  check(!paced || !sounds, sound, 'Use one sound in .s() on a track with .fast() or .slow().')
  const patterned = paced && Object.entries(controls).find(([, arg]) => arg.bars)
  check(!patterned, patterned?.[1] ?? node, `Use one number in .${patterned?.[0]}() on a track with .fast() or .slow().`)
  // SuperDough stops with an error on a sample that ends before it starts.
  check(!controls.begin || !controls.end || controls.begin.value < controls.end.value, controls.end?.call ?? node,
    'Use a .begin() smaller than .end(), so the sample starts before it ends.')
  // The calls were traversed from the outside in. Replay them in source order.
  return {
    name, notes: arg.value, literal, head: node.end, velocity, synth, ...sounds && { sounds }, sound, start: expr.start, end: expr.end,
    controls: Object.fromEntries(Object.entries(controls).reverse()),
  }
}

function expressions(source: string) {
  const openings: Span[] = []
  try {
    const body = parse(source, {
      ecmaVersion: 2022,
      onToken(token) {
        if (token.type.label === '(') openings.push(token)
        if (token.type.label === ')') openings.pop()
      },
    }).body
    return body.filter(node => node.type !== 'EmptyStatement').map(node => {
      check(node.type === 'ExpressionStatement', node, 'Use setcpm(), note() or stack().')
      return node.expression
    })
  } catch (error) {
    if (error instanceof SourceError) throw error
    if (error instanceof SyntaxError && 'pos' in error && typeof error.pos === 'number') {
      const start = error.pos
      const open = openings.at(-1)
      if (start === source.length && open) {
        throw new SourceError('Missing a closing parenthesis for this call.', open)
      }
      throw new SourceError(error.message.replace(/ \(\d+:\d+\)$/, ''), { start, end: start + 1 })
    }
    throw new SourceError('Simplify the expression or reduce its nesting.', { start: 0, end: 1 })
  }
}

// Read the program as data. Never evaluate editor text as JavaScript.
export function readProject(source: string) {
  const first = { start: 0, end: 1 }
  check(source.length <= limits.source, first, 'Use at most 240,000 characters.')
  const body = expressions(source)
  let cpm = 30
  let tempoAt: Span | undefined
  if (isCall(body[0], 'setcpm')) {
    const tempo = body[0]
    const arg = tempo.arguments[0]
    check(tempo.arguments.length === 1 && arg.type === 'Literal' && typeof arg.value === 'number'
      && arg.value >= tempoRange[0] / 4 && arg.value <= tempoRange[1] / 4, arg ?? tempo, 'Use setcpm from 11.25 to 50 (45–200 BPM).')
    cpm = arg.value
    tempoAt = { start: arg.start, end: arg.end }
    body.shift()
  }
  const root = body[0]
  check(body.length === 1, body[1] ?? first, 'Use one note track or wrap the tracks in stack().')
  const stacked = isCall(root, 'stack')
  const parts = stacked ? root.arguments : [root]
  check(parts.length > 0 && parts.length <= 8, root, 'Use one to eight tracks in stack().')
  let previous = root.start
  const tracks = parts.map((part, i) => {
    check(part.type !== 'SpreadElement', part, 'Use a note track here.')
    const label = source.slice(previous, part.start).trim().split('\n').at(-1)?.trim().match(/^\/\/[ \t]*(.+)$/)?.[1]
    previous = part.end
    return track(source, part, label?.trim().slice(0, 64) || `Track ${i + 1}`)
  })
  const title = source.match(/^\uFEFF?\/\/[ \t]*([^\r\n]+)/)?.[1]?.trim().slice(0, 80) || 'Untitled'
  /** The root expression, and where the arguments of stack() begin when the tracks are stacked. */
  const outer = { start: root.start, end: root.end, open: stacked ? skipTrivia(source, root.callee.end) + 1 : undefined }
  return { title, source, cps: cpm / 60, bpm: cpm * 4, tempo: tempoAt, tracks, root: outer }
}
