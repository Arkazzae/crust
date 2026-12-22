// A reference decoder for the FLAC subset used in the tests: STREAMINFO, fixed-blocksize
// frames, CONSTANT, VERBATIM and FIXED subframes, and both Rice coding methods.
import { crc16, crc8 } from '../src/export/flac.ts'

class Reader {
  at = 0
  bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
  bit() {
    const value = (this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1
    this.at++
    return value
  }
  read(size: number) {
    let value = 0
    for (let i = 0; i < size; i++) value = value * 2 + this.bit()
    return value
  }
  signed(size: number) {
    const value = this.read(size)
    return value >= 2 ** (size - 1) ? value - 2 ** size : value
  }
  align() {
    this.at = Math.ceil(this.at / 8) * 8
  }
}

export function decodeFlac(bytes: Uint8Array) {
  const r = new Reader(bytes)
  if (r.read(32) !== 0x664c6143) throw new Error('missing fLaC')
  let info: { sampleRate: number, channels: number, depth: number, total: number, block: number } | undefined
  for (let last = 0; !last;) {
    last = r.bit()
    const type = r.read(7)
    const length = r.read(24)
    const end = r.at + length * 8
    if (type === 0) {
      const block = r.read(16)
      r.read(16 + 24 + 24)
      info = { block, sampleRate: r.read(20), channels: r.read(3) + 1, depth: r.read(5) + 1, total: r.read(36) }
    }
    r.at = end
  }
  if (!info) throw new Error('missing STREAMINFO')
  const out = Array.from({ length: info.channels }, () => [] as number[])
  let frame = 0
  while (r.at / 8 < bytes.length) {
    const start = r.at / 8
    if (r.read(16) !== 0xfff8) throw new Error('lost sync at byte ' + start)
    const sizeCode = r.read(4)
    // Apple's decoder needs the rate in every frame. Code 0, which points to STREAMINFO, plays as silence there.
    if ({ 9: 44100, 10: 48000 }[r.read(4)] !== info.sampleRate) throw new Error('unexpected sample rate code')
    const assignment = r.read(4)
    const depthCode = r.read(3)
    const depth = { 4: 16, 6: 24 }[depthCode] ?? 0
    if (depth !== info.depth || r.read(1)) throw new Error('bad sample size')
    const lead = r.read(8)
    let number = lead
    if (lead >= 0x80) {
      let extra = 0
      while ((lead << extra) & 0x40) extra++
      number = lead & (0x3f >> extra)
      for (let i = 0; i < extra; i++) number = number * 64 + (r.read(8) & 0x3f)
    }
    if (number !== frame++) throw new Error('frame number ' + number)
    const size = sizeCode === 12 ? 4096 : sizeCode === 7 ? r.read(16) + 1 : 0
    if (!size) throw new Error('unexpected block size code')
    const header = bytes.subarray(start, r.at / 8)
    if (r.read(8) !== crc8(header)) throw new Error('header CRC')
    const count = assignment >= 8 ? 2 : assignment + 1
    const depths = Array.from({ length: count }, (_, i) =>
      depth + ((assignment === 8 && i === 1) || (assignment === 9 && i === 0) || (assignment === 10 && i === 1) ? 1 : 0))
    const channels = depths.map(d => subframe(r, size, d))
    r.align()
    const crc = crc16(bytes.subarray(start, r.at / 8))
    if (r.read(16) !== crc) throw new Error('frame CRC')
    let [a, b] = channels
    if (assignment === 8) b = a.map((left, i) => left - b[i])
    else if (assignment === 9) a = a.map((side, i) => side + b[i])
    else if (assignment === 10) {
      const mid = a, side = b
      a = mid.map((m, i) => (m * 2 + (side[i] & 1) + side[i]) / 2)
      b = mid.map((m, i) => (m * 2 + (side[i] & 1) - side[i]) / 2)
    }
    out[0].push(...a)
    if (count === 2) out[1].push(...b)
  }
  return { ...info, channels: out }
}

function subframe(r: Reader, size: number, depth: number) {
  if (r.bit()) throw new Error('subframe padding')
  const type = r.read(6)
  if (r.bit()) throw new Error('wasted bits are not used')
  if (type === 0) return Array(size).fill(r.signed(depth))
  if (type === 1) return Array.from({ length: size }, () => r.signed(depth))
  if (type < 8 || type > 12) throw new Error('unexpected subframe type ' + type)
  const order = type - 8
  const x = Array.from({ length: order }, () => r.signed(depth))
  const method = r.read(2)
  const width = method ? 5 : 4
  const partitionOrder = r.read(4)
  const residual: number[] = []
  for (let p = 0; p < 1 << partitionOrder; p++) {
    const k = r.read(width)
    const n = (size >> partitionOrder) - (p ? 0 : order)
    if (k === (1 << width) - 1) throw new Error('escape codes are not used')
    for (let i = 0; i < n; i++) {
      let q = 0
      while (!r.bit()) q++
      const u = q * 2 ** k + r.read(k)
      residual.push(u % 2 ? -(u + 1) / 2 : u / 2)
    }
  }
  for (const e of residual) {
    const i = x.length
    const p = order === 0 ? 0 : order === 1 ? x[i - 1] : order === 2 ? 2 * x[i - 1] - x[i - 2]
      : order === 3 ? 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3]
      : 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4]
    x.push(p + e)
  }
  return x
}
