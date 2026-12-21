// A zip archive of stored (uncompressed) files: audio barely compresses, and any unzip tool opens it.

const table = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (const byte of data) c = table[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export type Entry = { name: string, data: Uint8Array }

// DOS time and date fields for a moment in local time, as unzip tools show them.
function dos(date: Date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

/** Write a zip archive. Names use forward slashes and are stored as UTF-8. */
export function zip(entries: readonly Entry[], date = new Date()): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const { time, day } = dos(date)
  const files = entries.map(entry => ({ ...entry, path: encoder.encode(entry.name), crc: crc32(entry.data) }))
  const local = files.reduce((sum, file) => sum + 30 + file.path.length + file.data.length, 0)
  const central = files.reduce((sum, file) => sum + 46 + file.path.length, 0)
  if (local + central > 0xffffffff || files.length > 0xffff) throw new RangeError('The archive would be too large.')
  const out = new Uint8Array(local + central + 22)
  const view = new DataView(out.buffer)
  let at = 0
  const offsets: number[] = []
  for (const file of files) {
    offsets.push(at)
    view.setUint32(at, 0x04034b50, true)
    view.setUint16(at + 4, 20, true)
    // Bit 11: the name is UTF-8.
    view.setUint16(at + 6, 0x0800, true)
    view.setUint16(at + 8, 0, true)
    view.setUint16(at + 10, time, true)
    view.setUint16(at + 12, day, true)
    view.setUint32(at + 14, file.crc, true)
    view.setUint32(at + 18, file.data.length, true)
    view.setUint32(at + 22, file.data.length, true)
    view.setUint16(at + 26, file.path.length, true)
    view.setUint16(at + 28, 0, true)
    out.set(file.path, at + 30)
    out.set(file.data, at + 30 + file.path.length)
    at += 30 + file.path.length + file.data.length
  }
  const start = at
  for (const [i, file] of files.entries()) {
    view.setUint32(at, 0x02014b50, true)
    view.setUint16(at + 4, 20, true)
    view.setUint16(at + 6, 20, true)
    view.setUint16(at + 8, 0x0800, true)
    view.setUint16(at + 10, 0, true)
    view.setUint16(at + 12, time, true)
    view.setUint16(at + 14, day, true)
    view.setUint32(at + 16, file.crc, true)
    view.setUint32(at + 20, file.data.length, true)
    view.setUint32(at + 24, file.data.length, true)
    view.setUint16(at + 28, file.path.length, true)
    view.setUint32(at + 42, offsets[i], true)
    out.set(file.path, at + 46)
    at += 46 + file.path.length
  }
  view.setUint32(at, 0x06054b50, true)
  view.setUint16(at + 8, files.length, true)
  view.setUint16(at + 10, files.length, true)
  view.setUint32(at + 12, at - start, true)
  view.setUint32(at + 16, start, true)
  return out
}
