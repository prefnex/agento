import { Readable } from 'node:stream'
import { createInflateRaw } from 'node:zlib'
import type { FileUnderstandingLimits } from '#contracts/file_extractor'
import FileUnderstandingLimitException from '#exceptions/vault/file_understanding_limit_exception'
import FileUnderstandingTimeoutException from '#exceptions/vault/file_understanding_timeout_exception'

/**
 * Pre-parse zip-bomb guard for OOXML containers (FIL-11): DOCX/XLSX
 * are zip archives, and a hostile one can declare a tiny compressed
 * payload that inflates orders of magnitude beyond the worker's
 * memory. The guard reads ONLY the central directory (entry names,
 * compressed/uncompressed sizes) — no entry is decompressed — and
 * rejects when the entry count, the declared total uncompressed
 * size, or a single entry's expansion ratio break the ceilings.
 * ZIP64 end-of-record sentinels fall back to the extracted-char cap
 * during parse (stated limitation: the libraries themselves refuse
 * absurd archives, and the char cap bounds what reaches the model).
 */
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const EOCD_MIN_BYTES = 22
const MAX_COMMENT_BYTES = 0xffff
/** Per-entry ratio above this (with ≥1MiB declared) reads as a bomb. */
const MAX_EXPANSION_RATIO = 100
const RATIO_MIN_UNCOMPRESSED = 1024 * 1024

export function assertZipWithinLimits(bytes: Buffer, limits: FileUnderstandingLimits): void {
  const eocdOffset = findEndOfCentralDirectory(bytes)
  if (eocdOffset < 0) {
    // Not a readable zip at all — the real parser will reject it with
    // its own error; the guard only refuses declared-absurd shapes.
    return
  }

  const entryCount = bytes.readUInt16LE(eocdOffset + 10)
  const directoryOffset = bytes.readUInt32LE(eocdOffset + 16)
  const usesZip64 = entryCount === 0xffff || directoryOffset === 0xffffffff
  if (usesZip64) {
    return
  }
  if (entryCount > limits.maxZipEntries) {
    throw new FileUnderstandingLimitException('zip entries')
  }

  let cursor = directoryOffset
  let totalUncompressed = 0
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== CENTRAL_DIRECTORY_SIGNATURE) {
      return
    }
    const compressedSize = bytes.readUInt32LE(cursor + 20)
    const uncompressedSize = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const extraLength = bytes.readUInt16LE(cursor + 30)
    const commentLength = bytes.readUInt16LE(cursor + 32)

    totalUncompressed += uncompressedSize
    if (totalUncompressed > limits.maxUncompressedBytes) {
      throw new FileUnderstandingLimitException('zip uncompressed size')
    }
    if (
      uncompressedSize >= RATIO_MIN_UNCOMPRESSED &&
      uncompressedSize > MAX_EXPANSION_RATIO * Math.max(compressedSize, 1)
    ) {
      throw new FileUnderstandingLimitException('zip expansion ratio')
    }

    cursor += 46 + nameLength + extraLength + commentLength
  }
}

interface ZipEntrySpan {
  method: number
  compressedSize: number
  localHeaderOffset: number
}

/** Central-directory spans, or null when the shape is unreadable/ZIP64. */
function readEntrySpans(bytes: Buffer): ZipEntrySpan[] | null {
  const eocdOffset = findEndOfCentralDirectory(bytes)
  if (eocdOffset < 0) {
    return null
  }
  const entryCount = bytes.readUInt16LE(eocdOffset + 10)
  const directoryOffset = bytes.readUInt32LE(eocdOffset + 16)
  if (entryCount === 0xffff || directoryOffset === 0xffffffff) {
    return null
  }
  const spans: ZipEntrySpan[] = []
  let cursor = directoryOffset
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== CENTRAL_DIRECTORY_SIGNATURE) {
      return null
    }
    spans.push({
      method: bytes.readUInt16LE(cursor + 10),
      compressedSize: bytes.readUInt32LE(cursor + 20),
      localHeaderOffset: bytes.readUInt32LE(cursor + 42),
    })
    cursor +=
      46 +
      bytes.readUInt16LE(cursor + 28) +
      bytes.readUInt16LE(cursor + 30) +
      bytes.readUInt16LE(cursor + 32)
  }
  return spans
}

/**
 * Runtime decompression accounting (K051 R8): the declared-size
 * pre-filter alone trusts attacker-controlled numbers, so before
 * mammoth/exceljs parse anything, every entry is inflated through a
 * streaming counter that aborts the moment cumulative output passes
 * the ceiling. Compressed bytes feed entry by entry (bounded input
 * slice each); output is discarded, only counted — memory stays
 * O(chunk), never O(entry). A forged directory that under-declares
 * sizes still trips here because the counter measures reality.
 */
export async function assertZipInflatesWithinLimits(
  bytes: Buffer,
  limits: FileUnderstandingLimits,
  signal?: AbortSignal
): Promise<void> {
  const spans = readEntrySpans(bytes)
  if (spans === null) {
    return
  }
  let total = 0
  for (const span of spans) {
    if (signal?.aborted) {
      throw new FileUnderstandingTimeoutException()
    }
    const headerOffset = span.localHeaderOffset
    if (headerOffset + 30 > bytes.length || bytes.readUInt32LE(headerOffset) !== 0x04034b50) {
      return
    }
    const nameLength = bytes.readUInt16LE(headerOffset + 26)
    const extraLength = bytes.readUInt16LE(headerOffset + 28)
    const dataStart = headerOffset + 30 + nameLength + extraLength
    const data = bytes.subarray(dataStart, dataStart + span.compressedSize)

    if (span.method === 0) {
      total += data.length
    } else if (span.method === 8) {
      total += await countInflated(data, limits.maxUncompressedBytes - total)
    } else {
      // Unknown compression method: the real parser will reject it;
      // the guard only bounds what can actually inflate.
      continue
    }
    if (total > limits.maxUncompressedBytes) {
      throw new FileUnderstandingLimitException('zip uncompressed size')
    }
  }
}

async function countInflated(data: Buffer, remainingBudget: number): Promise<number> {
  if (remainingBudget < 0) {
    throw new FileUnderstandingLimitException('zip uncompressed size')
  }
  const inflater = createInflateRaw()
  let counted = 0
  const source = Readable.from([data])
  try {
    for await (const chunk of source.pipe(inflater)) {
      counted += (chunk as Buffer).length
      if (counted > remainingBudget) {
        throw new FileUnderstandingLimitException('zip uncompressed size')
      }
    }
  } catch (error) {
    inflater.destroy()
    if (error instanceof FileUnderstandingLimitException) {
      throw error
    }
    // Corrupt deflate stream: the real parser will reject it with its
    // own error; counting stops here without masking that verdict —
    // but partial output already counted toward the ceiling.
    return counted
  }
  return counted
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  const earliest = Math.max(0, bytes.length - EOCD_MIN_BYTES - MAX_COMMENT_BYTES)
  for (let offset = bytes.length - EOCD_MIN_BYTES; offset >= earliest; offset--) {
    if (bytes.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset
    }
  }
  return -1
}
