import type { FileUnderstandingLimits } from '#contracts/file_extractor'

/** Production-shaped caps for extractor unit tests. */
export const TEST_FILE_LIMITS: FileUnderstandingLimits = {
  maxInputBytes: 20 * 1024 * 1024,
  maxExtractedChars: 200_000,
  maxPdfPages: 100,
  maxSheets: 20,
  maxRowsPerSheet: 500,
  scannedPageMinChars: 40,
  summaryInputChars: 20_000,
  timeoutMs: 60_000,
  maxUncompressedBytes: 50 * 1024 * 1024,
  maxZipEntries: 1000,
  chatTempTtlMinutes: 60,
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

/** Minimal one-page PDF with a real text layer unpdf can read. */
export function textPdfBytes(text: string): Buffer {
  const stream = `BT /F1 10 Tf 50 700 Td (${escapePdfText(text)}) Tj ET`
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj${body}endobj\n`
  })
  const xref = offsets.length
  const xrefOffset = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${xref + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer<</Size ${xref + 1}/Root 1 0 R>>\nstartxref\n${xrefOffset}\n%%EOF`
  return Buffer.from(pdf, 'utf8')
}

/** One-page PDF with no text layer (scanned shape, FIL-02). */
export function scannedPdfBytes(): Buffer {
  return textPdfBytes('')
}

/**
 * Multi-page PDF: one text page per entry ('' = no text layer).
 * Font objects last; page/content object ids are sequential.
 */
export function multiPagePdfBytes(pageTexts: string[]): Buffer {
  const kids = pageTexts.map((_text, i) => `${3 + i * 2} 0 R`).join(' ')
  const objects: string[] = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Kids[${kids}]/Count ${pageTexts.length}>>`,
  ]
  pageTexts.forEach((text, i) => {
    const pageId = 3 + i * 2
    const contentId = pageId + 1
    const stream = `BT /F1 10 Tf 50 700 Td (${escapePdfText(text)}) Tj ET`
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${contentId} 0 R/Resources<</Font<</F1 ${3 + pageTexts.length * 2} 0 R>>>>>>`,
      `<</Length ${stream.length}>>stream\n${stream}\nendstream`
    )
  })
  objects.push('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>')

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj${body}endobj\n`
  })
  const xrefOffset = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefOffset}\n%%EOF`
  return Buffer.from(pdf, 'utf8')
}

/**
 * Rewrites every central-directory declared uncompressed size to a
 * tiny value while leaving the compressed payload intact — a forged
 * directory (K051 R8): declared checks pass, only runtime inflate
 * counting can catch the real expansion.
 */
export function shrinkDeclaredUncompressed(bytes: Buffer, value: number): Buffer {
  const copy = Buffer.from(bytes)
  const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02])
  let index = copy.indexOf(signature)
  while (index >= 0) {
    copy.writeUInt32LE(value, index + 24)
    index = copy.indexOf(signature, index + 4)
  }
  return copy
}

/** CRC-32 (IEEE) for handcrafted STORE zips. */
const CRC_TABLE: number[] = (() => {
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table.push(c >>> 0)
  }
  return table
})()

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Uncompressed (STORE) zip with a correct central directory. */
export function storeZipBytes(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0x0800, 6) // UTF-8 filename flag
    local.writeUInt16LE(0, 8) // STORE
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(entry.data.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    localChunks.push(local, name, entry.data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(entry.data.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centralChunks.push(central, name)

    offset += local.length + name.length + entry.data.length
  }
  const directoryOffset = offset
  const directory = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(directory.length, 12)
  eocd.writeUInt32LE(directoryOffset, 16)
  return Buffer.concat([...localChunks, directory, eocd])
}

/** Minimal valid DOCX (OOXML package mammoth accepts). */
export function docxBytes(text: string): Buffer {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return storeZipBytes([
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        'utf8'
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        'utf8'
      ),
    },
    {
      name: 'word/document.xml',
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${escaped}</w:t></w:r></w:p></w:body></w:document>`,
        'utf8'
      ),
    },
  ])
}

/** 1x1 transparent PNG (valid signature for the sniffer). */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

/** OLE2 compound-file magic: legacy .doc/.xls territory (FIL-01). */
export const LEGACY_DOC_BYTES = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(512),
])

/** DOS MZ header: an executable (FIL-10 mismatch fodder). */
export const EXE_BYTES = Buffer.concat([
  Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]),
  Buffer.alloc(256),
])

/**
 * Rewrites the first central-directory entry's declared uncompressed
 * size so the container claims an absurd inflation (zip-bomb shape,
 * FIL-11) while staying byte-valid otherwise.
 */
export function zipBombPatched(bytes: Buffer, claimedUncompressed: number): Buffer {
  const copy = Buffer.from(bytes)
  const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02])
  const index = copy.indexOf(signature)
  if (index < 0) {
    throw new Error('no central directory found')
  }
  copy.writeUInt32LE(claimedUncompressed, index + 24)
  return copy
}
