import { frames, quantize, type Audio } from './wav.ts'

// A small FLAC encoder: fixed predictors, Rice-coded residuals and stereo decorrelation.
// It favours clarity over the last few percent of compression.

const blockSize = 4096

// Each frame names its sample rate. The format also lets a frame point to the header instead, with code 0, but
// Apple's decoder, and so Safari, then reads no sound at all.
const rateCodes: Record<number, number> = { 88200: 1, 32000: 8, 44100: 9, 48000: 10, 96000: 11 }

class Bits {
  bytes = new Uint8Array(1 << 16)
  length = 0
  private value = 0
  private count = 0

  private push(byte: number) {
    if (this.length === this.bytes.length) {
      const next = new Uint8Array(this.bytes.length * 2)
      next.set(this.bytes)
      this.bytes = next
    }
    this.bytes[this.length++] = byte
  }

  /** Write the low `size` bits of a non-negative value, most significant bit first. */
  write(value: number, size: number) {
    while (size > 24) {
      size -= 24
      this.write(Math.floor(value / 2 ** size) % 2 ** 24, 24)
      value %= 2 ** size
    }
    for (let i = size - 1; i >= 0; i--) {
      this.value = (this.value << 1) | ((value >>> i) & 1)
      if (++this.count === 8) {
        this.push(this.value)
        this.value = 0
        this.count = 0
      }
    }
  }

  signed(value: number, size: number) {
    this.write(value < 0 ? value + 2 ** size : value, size)
  }

  unary(zeros: number) {
    while (zeros >= 24) {
      this.write(0, 24)
      zeros -= 24
    }
    this.write(1, zeros + 1)
  }

  align() {
    if (this.count) this.write(0, 8 - this.count)
  }

  view(start = 0) {
    return this.bytes.subarray(start, this.length)
  }
}

const crc8Table = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff
  return c
})
const crc16Table = Array.from({ length: 256 }, (_, n) => {
  let c = n << 8
  for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff
  return c
})

export function crc8(bytes: Uint8Array) {
  let c = 0
  for (const byte of bytes) c = crc8Table[c ^ byte]
  return c
}

export function crc16(bytes: Uint8Array) {
  let c = 0
  for (const byte of bytes) c = ((c << 8) & 0xffff) ^ crc16Table[(c >> 8) ^ byte]
  return c
}

// Residuals of the fixed polynomial predictors of order 0 to 4.
function residuals(x: ArrayLike<number>, order: number) {
  const out = new Float64Array(x.length - order)
  for (let i = order; i < x.length; i++) {
    let p = 0
    if (order === 1) p = x[i - 1]
    else if (order === 2) p = 2 * x[i - 1] - x[i - 2]
    else if (order === 3) p = 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3]
    else if (order === 4) p = 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4]
    out[i - order] = x[i] - p
  }
  return out
}

const zigzag = (r: number) => r >= 0 ? 2 * r : -2 * r - 1

type Partition = { parameter: number, bits: number }
type Coding = { order: number, partitionOrder: number, partitions: Partition[], bits: number }

// Estimate the Rice-coded size of one partition from the sum of its zigzag values.
function partition(sum: number, count: number): Partition {
  const guess = count && sum > count ? Math.floor(Math.log2(sum / count)) : 0
  let best: Partition = { parameter: 0, bits: Infinity }
  for (let k = Math.max(0, guess - 1); k <= Math.min(30, guess + 1); k++) {
    const bits = count * (k + 1) + Math.max(0, sum / 2 ** k - count / 2)
    if (bits < best.bits) best = { parameter: k, bits }
  }
  return best
}

// Choose the predictor order and partitioning with the smallest estimated size.
function plan(samples: ArrayLike<number>): Coding | undefined {
  let best: Coding | undefined
  for (let order = 0; order <= Math.min(4, samples.length - 1); order++) {
    const values = residuals(samples, order)
    const sums = new Float64Array(values.length + 1)
    for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i] + zigzag(values[i])
    for (let p = 0; p <= 8; p++) {
      const size = samples.length >> p
      if (samples.length % (1 << p) || size <= order) break
      const partitions: Partition[] = []
      let bits = order * 32
      for (let i = 0; i < 1 << p; i++) {
        const from = i ? i * size - order : 0
        const to = (i + 1) * size - order
        const part = partition(sums[to] - sums[from], to - from)
        partitions.push(part)
        bits += part.bits + 5
      }
      if (!best || bits < best.bits) best = { order, partitionOrder: p, partitions, bits }
    }
  }
  return best
}

function subframe(out: Bits, samples: ArrayLike<number>, depth: number, coding = plan(samples)) {
  let constant = true
  for (let i = 1; i < samples.length && constant; i++) constant = samples[i] === samples[0]
  if (constant) {
    out.write(0, 8)
    out.signed(samples[0], depth)
    return
  }
  if (!coding || coding.bits >= samples.length * depth) {
    out.write(0b00000010, 8)
    for (let i = 0; i < samples.length; i++) out.signed(samples[i], depth)
    return
  }
  out.write(0b00010000 | (coding.order << 1), 8)
  for (let i = 0; i < coding.order; i++) out.signed(samples[i], depth)
  // Method 1 uses five-bit Rice parameters, enough for 24-bit residuals.
  out.write(1, 2)
  out.write(coding.partitionOrder, 4)
  const values = residuals(samples, coding.order)
  const size = samples.length >> coding.partitionOrder
  coding.partitions.forEach((part, i) => {
    out.write(part.parameter, 5)
    const scale = 2 ** part.parameter
    for (let j = i ? i * size - coding.order : 0; j < (i + 1) * size - coding.order; j++) {
      const u = zigzag(values[j])
      const q = Math.floor(u / scale)
      out.unary(q)
      if (part.parameter) out.write(u - q * scale, part.parameter)
    }
  })
}

function utf8Number(out: Bits, value: number) {
  if (value < 0x80) return out.write(value, 8)
  const bytes: number[] = []
  let rest = value
  let room = 0x3f
  while (rest > room) {
    bytes.unshift(0x80 | (rest & 0x3f))
    rest = Math.floor(rest / 64)
    room >>= 1
  }
  const lead = (0xff00 >> (bytes.length + 1)) & 0xff
  out.write(lead | rest, 8)
  for (const byte of bytes) out.write(byte, 8)
}

export function encodeFlac(audio: Audio, depth: 16 | 24): Uint8Array<ArrayBuffer> {
  const count = audio.channels.length
  if (count < 1 || count > 2) throw new RangeError('Use mono or stereo audio.')
  const length = frames(audio)
  const samples = audio.channels.map(channel => quantize(channel, depth))
  const out = new Bits()
  out.write(0x664c6143, 32) // fLaC
  out.write(1, 1) // last metadata block
  out.write(0, 7) // STREAMINFO
  out.write(34, 24)
  out.write(blockSize, 16)
  out.write(blockSize, 16)
  out.write(0, 24)
  out.write(0, 24)
  out.write(audio.sampleRate, 20)
  out.write(count - 1, 3)
  out.write(depth - 1, 5)
  out.write(length, 36)
  for (let i = 0; i < 4; i++) out.write(0, 32) // MD5 left unset

  for (let index = 0, start = 0; start < length; index++, start += blockSize) {
    const size = Math.min(blockSize, length - start)
    const blocks = samples.map(channel => channel.subarray(start, start + size))
    let assignment = count - 1
    let channels: ArrayLike<number>[] = blocks
    let depths: number[] = blocks.map(() => depth)
    let codings: (Coding | undefined)[] = count === 1 ? [plan(blocks[0])] : []
    if (count === 2) {
      const [left, right] = blocks
      const side = new Int32Array(size)
      const mid = new Int32Array(size)
      for (let i = 0; i < size; i++) {
        side[i] = left[i] - right[i]
        mid[i] = (left[i] + right[i]) >> 1
      }
      const [l, r, s, m] = [left, right, side, mid].map(channel => plan(channel))
      const bits = (coding?: Coding) => coding?.bits ?? Infinity
      const options = [
        { assignment: 1, bits: bits(l) + bits(r), channels: [left, right], codings: [l, r], depths: [depth, depth] },
        { assignment: 8, bits: bits(l) + bits(s), channels: [left, side], codings: [l, s], depths: [depth, depth + 1] },
        { assignment: 9, bits: bits(s) + bits(r), channels: [side, right], codings: [s, r], depths: [depth + 1, depth] },
        { assignment: 10, bits: bits(m) + bits(s), channels: [mid, side], codings: [m, s], depths: [depth, depth + 1] },
      ]
      const best = options.reduce((a, b) => b.bits < a.bits ? b : a)
      assignment = best.assignment
      channels = best.channels
      codings = best.codings
      depths = best.depths
    }
    const frameStart = out.length
    out.write(0xfff8, 16)
    out.write(size === blockSize ? 0b1100 : 0b0111, 4)
    out.write(rateCodes[audio.sampleRate] ?? 0, 4)
    out.write(assignment, 4)
    out.write(depth === 16 ? 0b100 : 0b110, 3)
    out.write(0, 1)
    utf8Number(out, index)
    if (size !== blockSize) out.write(size - 1, 16)
    out.write(crc8(out.view(frameStart)), 8)
    channels.forEach((channel, i) => subframe(out, channel, depths[i], codings[i]))
    out.align()
    out.write(crc16(out.view(frameStart)), 16)
  }
  return out.view().slice()
}
