import { parse, type Expression, type Program } from 'acorn'

export const bars = 8
export const steps = 16
const synths = ['sbd', 'sine', 'triangle', 'sawtooth', 'square']
const ranges = {
  attack: [0, 2], decay: [0, 2], sustain: [0, 1], release: [0, 3],
  gain: [0, 1.5], pan: [0, 1], orbit: [0, 15],
  lpf: [20, 20000], lpq: [0, 18], hpf: [10, 16000],
  room: [0, 1], delay: [0, 0.9], delaytime: [0, 1],
  distort: [0, 1], crush: [1, 16], postgain: [0, 1.5],
} as const

export type Parameter = keyof typeof ranges
export type Argument = { value: number, start: number, end: number }
export type Track = {
  name: string
  notes: string
  synth: string
  controls: Partial<Record<Parameter, Argument>>
}

function parameter(key: string): key is Parameter {
  return Object.hasOwn(ranges, key)
}

function requireShape(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function call(node: Program['body'][number], name: string) {
  requireShape(node.type === 'ExpressionStatement', `Expected ${name}()`)
  const expr = node.expression
  requireShape(expr.type === 'CallExpression' && expr.callee.type === 'Identifier'
    && !expr.optional && expr.callee.name === name, `Expected ${name}()`)
  return expr.arguments
}

function track(expr: Expression, name: string): Track {
  const controls: Track['controls'] = {}
  let synth = ''
  let node = expr
  while (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const member = node.callee
    const arg = node.arguments[0]
    requireShape(!node.optional && !member.computed && !member.optional
      && member.property.type === 'Identifier' && member.object.type !== 'Super'
      && node.arguments.length === 1 && arg.type === 'Literal', 'Expected one literal control')
    const key = member.property.name
    const value = arg.value
    if (key === 's') {
      requireShape(!synth && typeof value === 'string' && synths.includes(value), 'Unsupported synth')
      synth = value
    } else {
      requireShape(parameter(key) && !controls[key] && typeof value === 'number', 'Unsupported control')
      const [min, max] = ranges[key]
      requireShape(value >= min && value <= max, `Invalid ${key}`)
      if (key === 'orbit' || key === 'crush') requireShape(Number.isInteger(value), `Invalid ${key}`)
      controls[key] = { value, start: arg.start, end: arg.end }
    }
    node = member.object
  }
  requireShape(synth && node.type === 'CallExpression' && !node.optional
    && node.callee.type === 'Identifier' && node.callee.name === 'note'
    && node.arguments.length === 1, 'Expected a synth track')
  const literal = node.arguments[0]
  requireShape(literal.type === 'Literal' && typeof literal.value === 'string', 'Expected notes')
  const notes = literal.value
  const groups = notes.slice(2, -2).split('] [')
  requireShape(notes.startsWith('<[') && notes.endsWith(']>') && groups.length === bars
    && groups.every(group => {
      const row = group.split(' ')
      return row.length === steps && row.every(token => /^(?:~|[a-g]#?[1-7])$/.test(token))
    }), 'Expected eight bars of sixteen steps')
  // The calls were traversed from the outside in. Replay them in source order.
  return { name, notes, synth, controls: Object.fromEntries(Object.entries(controls).reverse()) }
}

// Stage 1 reads only the bundled, fixed-grid demo. Never execute the input.
export function readProject(source: string) {
  requireShape(source.length < 32000, 'Source too large')
  const body = parse(source, { ecmaVersion: 2022 }).body
  requireShape(body.length === 2, 'Expected setcpm and one stack')
  const tempo = call(body[0], 'setcpm')
  const arg = tempo[0]
  requireShape(tempo.length === 1 && arg.type === 'Literal' && typeof arg.value === 'number'
    && arg.value >= 11.25 && arg.value <= 50, 'Invalid tempo')
  const parts = call(body[1], 'stack')
  requireShape(parts.length > 0 && parts.length <= 8, 'Expected up to eight tracks')
  let previous = body[1].start
  const tracks = parts.map((part, i) => {
    requireShape(part.type !== 'SpreadElement', 'Expected a track')
    const name = source.slice(previous, part.start).match(/\/\/\s*([^\r\n]+)/)?.[1]?.trim()
    previous = part.end
    return track(part, name || `Track ${i + 1}`)
  })
  const title = source.match(/^\/\/\s*([^\r\n]+)/)?.[1]?.trim() || 'Untitled'
  return { title, source, cps: arg.value / 60, bpm: arg.value * 4, tracks }
}
