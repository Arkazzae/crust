// Ogg encapsulation for Opus packets (RFC 3533 and RFC 7845).

export type Packet = { data: Uint8Array, samples: number }

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n << 24
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1
  return c >>> 0
})

export function oggCrc(bytes: Uint8Array) {
  let c = 0
  for (const byte of bytes) c = ((c << 8) ^ crcTable[((c >>> 24) ^ byte) & 0xff]) >>> 0
  return c
}

export function opusHead(channels: number, preSkip: number, inputRate: number) {
  const head = new Uint8Array(19)
  const view = new DataView(head.buffer)
  head.set(new TextEncoder().encode('OpusHead'))
  head[8] = 1
  head[9] = channels
  view.setUint16(10, preSkip, true)
  view.setUint32(12, inputRate, true)
  return head
}

function opusTags(vendor: string) {
  const name = new TextEncoder().encode(vendor)
  const tags = new Uint8Array(8 + 4 + name.length + 4)
  const view = new DataView(tags.buffer)
  tags.set(new TextEncoder().encode('OpusTags'))
  view.setUint32(8, name.length, true)
  tags.set(name, 12)
  return tags
}

function page(packets: Uint8Array[], granule: number, serial: number, sequence: number, flags: number) {
  const lacing: number[] = []
  for (const packet of packets) {
    for (let left = packet.length; ; left -= 255) {
      lacing.push(Math.min(255, left))
      if (left < 255) break
    }
  }
  const size = packets.reduce((sum, packet) => sum + packet.length, 0)
  const out = new Uint8Array(27 + lacing.length + size)
  const view = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags])
  view.setUint32(6, granule % 2 ** 32, true)
  view.setUint32(10, Math.floor(granule / 2 ** 32), true)
  view.setUint32(14, serial, true)
  view.setUint32(18, sequence, true)
  out[26] = lacing.length
  out.set(lacing, 27)
  let at = 27 + lacing.length
  for (const packet of packets) {
    out.set(packet, at)
    at += packet.length
  }
  view.setUint32(22, oggCrc(out), true)
  return out
}

/**
 * Wrap Opus packets in Ogg pages. `head` is the OpusHead packet and `total` the number of
 * 48 kHz samples to keep, which trims the encoder's padding at the end.
 */
export function muxOpus(head: Uint8Array, packets: Packet[], total: number, serial = 0x43525354): Uint8Array<ArrayBuffer> {
  const preSkip = new DataView(head.buffer, head.byteOffset).getUint16(10, true)
  const pages = [page([head], 0, serial, 0, 2), page([opusTags('Crust')], 0, serial, 1, 0)]
  let granule = preSkip
  let batch: Uint8Array[] = []
  let segments = 0
  const flush = (last: boolean) => {
    const end = last ? preSkip + total : granule
    pages.push(page(batch, end, serial, pages.length, last ? 4 : 0))
    batch = []
    segments = 0
  }
  packets.forEach((packet, i) => {
    const needed = Math.floor(packet.data.length / 255) + 1
    if (segments + needed > 255) flush(false)
    batch.push(packet.data)
    segments += needed
    granule += packet.samples
    if (i === packets.length - 1) flush(true)
  })
  if (!packets.length) flush(true)
  const out = new Uint8Array(pages.reduce((sum, item) => sum + item.length, 0))
  let at = 0
  for (const item of pages) {
    out.set(item, at)
    at += item.length
  }
  return out
}
