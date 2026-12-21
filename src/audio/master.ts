/**
 * The master: gain, a three-band EQ and a limiter after every track. Studio keeps it with the project
 * in this browser. The .strudel file does not carry it, so Strudel plays the file without it.
 */
export interface Master {
  /** Decibels before the EQ and the limiter. */
  gain: number
  low: number
  mid: number
  high: number
  limit: boolean
}

export const flatMaster: Master = { gain: 0, low: 0, mid: 0, high: 0, limit: false }
export const masterRange = 12
export const masterLevels = ['gain', 'low', 'mid', 'high'] as const
export type MasterLevel = (typeof masterLevels)[number]

const bands: { key: Exclude<MasterLevel, 'gain'>, type: BiquadFilterType, frequency: number, q: number }[] = [
  { key: 'low', type: 'lowshelf', frequency: 120, q: 0.7 },
  { key: 'mid', type: 'peaking', frequency: 1000, q: 0.8 },
  { key: 'high', type: 'highshelf', frequency: 8000, q: 0.7 },
]

// The limiter holds peaks at -0.3 dBFS. The compressor catches them and a clipper takes what slips through.
const threshold = -1.5
const ratio = 20
export const ceiling = 10 ** (-0.3 / 20)
// A compressor adds makeup gain, 0.6 power of what it takes off at full scale. Remove it, so quiet passages keep their level.
const makeup = 10 ** (0.6 * threshold * (1 - 1 / ratio) / 20)

export function isFlat(master: Master) {
  return !master.limit && masterLevels.every(key => master[key] === 0)
}

/** Settings from storage. Anything unexpected falls back to flat, value by value. */
export function readMaster(data: unknown): Master {
  const record = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  const level = (key: MasterLevel) => {
    const value = record[key]
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= masterRange ? value : 0
  }
  return { gain: level('gain'), low: level('low'), mid: level('mid'), high: level('high'), limit: record.limit === true }
}

/** A short description for the export dialog, such as "Low +3 dB, limiter". */
export function describeMaster(master: Master) {
  if (isFlat(master)) return 'Flat'
  const names: Record<MasterLevel, string> = { gain: 'Gain', low: 'Low', mid: 'Mid', high: 'High' }
  const parts = masterLevels.filter(key => master[key] !== 0).map(key => `${names[key]} ${decibels(master[key])}`)
  if (master.limit) parts.push('limiter')
  const text = parts.join(', ')
  return text[0].toUpperCase() + text.slice(1)
}

export function decibels(value: number) {
  return (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(1).replace(/\.0$/, '') + ' dB'
}

function clipper(context: BaseAudioContext) {
  const size = 4097
  const curve = new Float32Array(size)
  for (let i = 0; i < size; i++) curve[i] = Math.max(-ceiling, Math.min(ceiling, i / (size - 1) * 2 - 1))
  return new WaveShaperNode(context, { curve })
}

/**
 * Route input through the master into output. Flat settings connect them directly, so the sound is
 * exactly what the Strudel file plays. Set changes values in place while the same nodes fit.
 */
export function masterChain(context: BaseAudioContext, input: AudioNode, output: AudioNode, master: Master) {
  let nodes: AudioNode[] = []
  let filters: BiquadFilterNode[] = []
  let trim: GainNode | undefined
  let shape = ''
  const shapeOf = (next: Master) => [next.gain !== 0, bands.some(band => next[band.key] !== 0), next.limit].join()

  function disconnect() {
    input.disconnect()
    nodes.forEach(node => node.disconnect())
    nodes = []
    filters = []
    trim = undefined
  }

  function build(next: Master) {
    disconnect()
    shape = shapeOf(next)
    if (next.gain !== 0) {
      trim = new GainNode(context, { gain: 10 ** (next.gain / 20) })
      nodes.push(trim)
    }
    if (bands.some(band => next[band.key] !== 0)) {
      filters = bands.map(band => new BiquadFilterNode(context, {
        type: band.type, frequency: band.frequency, Q: band.q, gain: next[band.key],
      }))
      nodes.push(...filters)
    }
    if (next.limit) {
      nodes.push(
        new DynamicsCompressorNode(context, { threshold, knee: 0, ratio, attack: 0.002, release: 0.15 }),
        new GainNode(context, { gain: makeup }),
        clipper(context),
      )
    }
    let last = input
    for (const node of nodes) {
      last.connect(node)
      last = node
    }
    last.connect(output)
  }

  build(master)
  return {
    set(next: Master) {
      if (shapeOf(next) !== shape) return build(next)
      if (trim) trim.gain.value = 10 ** (next.gain / 20)
      filters.forEach((filter, i) => { filter.gain.value = next[bands[i].key] })
    },
    release: disconnect,
  }
}

export type MasterChain = ReturnType<typeof masterChain>
