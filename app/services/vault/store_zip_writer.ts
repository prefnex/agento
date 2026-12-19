/**
 * Minimal streaming ZIP writer (K049 download-all, VLT-24; ZIP64
 * per K049-R11): no zip dependency exists in the stack, and entries
 * are streamed as STORE (method 0, no compression) so a vault file
 * is never held whole in memory (FS-05).
 *
 * ZIP64 is always on: entry sizes are only known after streaming,
 * so the local header commits to ZIP64 extra fields + sentinels and
 * a 64-bit data descriptor, the central directory carries the real
 * sizes/offset in its ZIP64 extra field, and the archive ends with
 * a ZIP64 end-of-central-directory record + locator. `{forceZip64}`
 * is accepted for test-mode symmetry (the encoding is exercised on
 * every archive, small or large).
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32Update(crc: number, chunk: Uint8Array): number {
  let value = crc ^ 0xffffffff
  for (const element of chunk) {
    value = CRC_TABLE[(value ^ element) & 0xff] ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { time: number; day: number } {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

/** A name a zip entry can safely carry: no directories, no controls. */
export function safeZipEntryName(name: string): string {
  const base = name
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part.length > 0 && part !== '.' && part !== '..')
    .pop()
  const cleaned = (base ?? 'file')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
  return cleaned.length > 0 ? cleaned : 'file'
}

export interface ZipEntrySource {
  name: string
  source: AsyncIterable<Uint8Array>
}

export interface StoreZipWriterOptions {
  /** Accepted for test symmetry; ZIP64 encoding is always emitted. */
  forceZip64?: boolean
}

interface CentralRecord {
  nameBytes: Buffer
  crc: number
  size: number
  offset: number
  time: number
  day: number
}

const ZIP64_EXTRA_HEADER = 0x0001
const SENTINEL_32 = 0xffffffff

export class StoreZipWriter {
  private offset = 0
  private records: CentralRecord[] = []

  constructor(
    private write: (chunk: Buffer) => Promise<void>,
    _options: StoreZipWriterOptions = {}
  ) {}

  private async emit(chunk: Buffer): Promise<void> {
    await this.write(chunk)
    this.offset += chunk.length
  }

  async addEntry(entry: ZipEntrySource): Promise<void> {
    const name = this.uniqueName(safeZipEntryName(entry.name))
    const nameBytes = Buffer.from(name, 'utf8')
    const { time, day } = dosDateTime(new Date())
    const offset = this.offset

    // Local header: ZIP64 extra (16 zero bytes — real sizes land in
    // the data descriptor and the central directory), size fields
    // sentinel, version needed 45.
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(45, 4) // version needed (ZIP64)
    header.writeUInt16LE(0x0808, 6) // UTF-8 names + data descriptor
    header.writeUInt16LE(0, 8) // STORE
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(day, 12)
    header.writeUInt32LE(0, 14) // crc deferred to descriptor
    header.writeUInt32LE(SENTINEL_32, 18)
    header.writeUInt32LE(SENTINEL_32, 22)
    header.writeUInt16LE(nameBytes.length, 26)
    header.writeUInt16LE(20, 28) // zip64 extra: 4B header + 16B sizes
    await this.emit(header)
    await this.emit(nameBytes)
    const localExtra = Buffer.alloc(20)
    localExtra.writeUInt16LE(ZIP64_EXTRA_HEADER, 0)
    localExtra.writeUInt16LE(16, 2)
    await this.emit(localExtra)

    let crc = 0
    let size = 0
    for await (const chunk of entry.source) {
      crc = crc32Update(crc, chunk)
      size += chunk.length
      await this.emit(Buffer.from(chunk))
    }

    // ZIP64 data descriptor: signature, crc32, compressed, uncompressed.
    const descriptor = Buffer.alloc(24)
    descriptor.writeUInt32LE(0x08074b50, 0)
    descriptor.writeUInt32LE(crc, 4)
    descriptor.writeBigUInt64LE(BigInt(size), 8)
    descriptor.writeBigUInt64LE(BigInt(size), 16)
    await this.emit(descriptor)

    this.records.push({ nameBytes, crc, size, offset, time, day })
  }

  private uniqueName(name: string): string {
    const existing = new Set(this.records.map((record) => record.nameBytes.toString('utf8')))
    if (!existing.has(name)) {
      return name
    }
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    for (let counter = 2; ; counter++) {
      const candidate = `${stem} (${counter})${ext}`
      if (!existing.has(candidate)) {
        return candidate
      }
    }
  }

  async finish(): Promise<void> {
    const centralStart = this.offset
    for (const record of this.records) {
      const central = Buffer.alloc(46)
      central.writeUInt32LE(0x02014b50, 0)
      central.writeUInt16LE(45, 4) // version made by (ZIP64)
      central.writeUInt16LE(45, 6) // version needed
      central.writeUInt16LE(0x0808, 8)
      central.writeUInt16LE(0, 10)
      central.writeUInt16LE(record.time, 12)
      central.writeUInt16LE(record.day, 14)
      central.writeUInt32LE(record.crc, 16)
      central.writeUInt32LE(SENTINEL_32, 20) // compressed size in extra
      central.writeUInt32LE(SENTINEL_32, 24) // uncompressed size in extra
      central.writeUInt16LE(record.nameBytes.length, 28)
      central.writeUInt16LE(28, 30) // zip64 extra: 4B header + 24B values
      central.writeUInt16LE(0, 32) // comment
      central.writeUInt16LE(0, 34) // disk start
      central.writeUInt16LE(0, 36) // internal attrs
      central.writeUInt32LE(0, 38) // external attrs
      central.writeUInt32LE(SENTINEL_32, 42) // offset in extra
      await this.emit(central)
      await this.emit(record.nameBytes)
      const extra = Buffer.alloc(28)
      extra.writeUInt16LE(ZIP64_EXTRA_HEADER, 0)
      extra.writeUInt16LE(24, 2)
      extra.writeBigUInt64LE(BigInt(record.size), 4) // uncompressed
      extra.writeBigUInt64LE(BigInt(record.size), 12) // compressed
      extra.writeBigUInt64LE(BigInt(record.offset), 20) // local header offset
      await this.emit(extra)
    }
    const centralSize = this.offset - centralStart
    const count = this.records.length

    // ZIP64 end of central directory record.
    const eocd64Offset = this.offset
    const eocd64 = Buffer.alloc(56)
    eocd64.writeUInt32LE(0x06064b50, 0)
    eocd64.writeBigUInt64LE(44n, 4) // size of record after this field
    eocd64.writeUInt16LE(45, 12) // version made by
    eocd64.writeUInt16LE(45, 14) // version needed
    eocd64.writeUInt32LE(0, 16) // disk number
    eocd64.writeUInt32LE(0, 20) // central directory disk
    eocd64.writeBigUInt64LE(BigInt(count), 24) // entries on this disk
    eocd64.writeBigUInt64LE(BigInt(count), 32) // entries total
    eocd64.writeBigUInt64LE(BigInt(centralSize), 40)
    eocd64.writeBigUInt64LE(BigInt(centralStart), 48)
    await this.emit(eocd64)

    // ZIP64 locator.
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeUInt32LE(0, 4) // disk with the ZIP64 EOCD
    locator.writeBigUInt64LE(BigInt(eocd64Offset), 8)
    locator.writeUInt32LE(1, 16) // total disks
    await this.emit(locator)

    // Classic EOCD with sentinels pointing at the ZIP64 record.
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(0, 4)
    end.writeUInt16LE(0, 6)
    end.writeUInt16LE(0xffff, 8)
    end.writeUInt16LE(0xffff, 10)
    end.writeUInt32LE(SENTINEL_32, 12)
    end.writeUInt32LE(SENTINEL_32, 16)
    end.writeUInt16LE(0, 20)
    await this.emit(end)
  }
}
