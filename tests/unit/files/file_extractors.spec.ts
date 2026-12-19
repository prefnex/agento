import { test } from '@japa/runner'
import ExcelJS from 'exceljs'
import AiGateway, {
  type AiEmbedInput,
  type AiEmbedResult,
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
} from '#contracts/ai_gateway'
import FileTypeMismatchException from '#exceptions/vault/file_type_mismatch_exception'
import FileUnderstandingLimitException from '#exceptions/vault/file_understanding_limit_exception'
import UnsupportedFileTypeException from '#exceptions/vault/unsupported_file_type_exception'
import FileExtractorDispatcher from '#integrations/files/file_extractor_dispatcher'
import {
  EXE_BYTES,
  LEGACY_DOC_BYTES,
  PNG_1X1,
  TEST_FILE_LIMITS,
  docxBytes,
  multiPagePdfBytes,
  scannedPdfBytes,
  shrinkDeclaredUncompressed,
  textPdfBytes,
  zipBombPatched,
} from './file_fixtures.ts'

/**
 * Fake vision gateway: records every call, answers vision calls
 * with a marker text, and refuses chat so tests prove which path
 * served the read.
 */
class FakeVisionGateway extends AiGateway {
  generateCalls: AiGenerateTextInput[] = []
  /** Queued vision outcomes consumed per visual call (string or Error). */
  visionQueue: Array<string | Error> = []
  filePartCalls = 0

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    this.generateCalls.push(input)
    const hasVisualPart = input.messages.some(
      (message) =>
        Array.isArray(message.content) &&
        message.content.some((part) => part.type === 'image' || part.type === 'file')
    )
    if (
      input.messages.some(
        (message) =>
          Array.isArray(message.content) &&
          message.content.some(
            (part) => part.type === 'file' && part.mimeType === 'application/pdf'
          )
      )
    ) {
      this.filePartCalls++
    }
    const queued = hasVisualPart ? this.visionQueue.shift() : undefined
    if (queued instanceof Error) {
      throw queued
    }
    return {
      text:
        queued ??
        (hasVisualPart
          ? 'VISION-TEXT-MARKER scanned lease between Omar and Sara'
          : 'should-not-be-used'),
      toolCalls: [],
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: 0,
      modelId: 'fake-vision-model',
      providerId: 'fake-provider',
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(_input: AiStreamTextInput): Promise<AiStreamTextResult> {
    throw new Error('streamText not used by extractor tests')
  }

  async embed(_input: AiEmbedInput): Promise<AiEmbedResult> {
    throw new Error('embed not used by extractor tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

async function xlsxBytes(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Ledger')
  sheet.addRow(['Party', 'Rent amount'])
  sheet.addRow(['Omar Haddad', 12000])
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

test.group('File extractors sniffing and parsing (K051 FIL-01/02/10/11)', () => {
  test('text PDF extracts its text layer locally', async ({ assert }) => {
    const gateway = new FakeVisionGateway()
    const extractor = new FileExtractorDispatcher(gateway)
    const result = await extractor.extract(
      {
        bytes: textPdfBytes('Hello Contract World marker with plenty of text here'),
        fileName: 'contract.pdf',
        mimeType: 'application/pdf',
      },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.equal(result.kind, 'pdf')
    assert.include(result.text, 'Hello Contract World marker with plenty of text here')
    assert.deepEqual(result.scannedPages, [])
    assert.equal(gateway.generateCalls.length, 0)
  })

  test('scanned PDF pages route to the vision gateway (FIL-02)', async ({ assert }) => {
    const gateway = new FakeVisionGateway()
    const extractor = new FileExtractorDispatcher(gateway)
    const result = await extractor.extract(
      {
        bytes: scannedPdfBytes(),
        fileName: 'scan.pdf',
        mimeType: 'application/pdf',
      },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.deepEqual(result.scannedPages, [1])
    assert.include(result.text, 'VISION-TEXT-MARKER')
    assert.isTrue(gateway.generateCalls.length >= 1)
    assert.equal(gateway.generateCalls[0]?.capability, 'vision')
  })

  test('DOCX extracts raw text via mammoth', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const result = await extractor.extract(
      {
        bytes: docxBytes('Quarterly budget DOCX-MARKER inside'),
        fileName: 'budget.docx',
      },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.equal(result.kind, 'docx')
    assert.include(result.text, 'DOCX-MARKER')
  })

  test('XLSX becomes headed TSV text with sheet and cell values', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const result = await extractor.extract(
      { bytes: await xlsxBytes(), fileName: 'ledger.xlsx' },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.equal(result.kind, 'xlsx')
    assert.include(result.text, 'Ledger')
    assert.include(result.text, 'Omar Haddad')
    assert.include(result.text, '12000')
  })

  test('plain text passes through as UTF-8', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const result = await extractor.extract(
      { bytes: Buffer.from('plain text note MARKER-1', 'utf8'), fileName: 'note.txt' },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.equal(result.kind, 'text')
    assert.include(result.text, 'MARKER-1')
  })

  test('images read through the vision gateway only', async ({ assert }) => {
    const gateway = new FakeVisionGateway()
    const extractor = new FileExtractorDispatcher(gateway)
    const result = await extractor.extract(
      { bytes: PNG_1X1, fileName: 'photo.png', mimeType: 'image/png' },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.equal(result.kind, 'image')
    assert.include(result.text, 'VISION-TEXT-MARKER')
    assert.equal(gateway.generateCalls.length, 1)
    assert.equal(gateway.generateCalls[0]?.capability, 'vision')
  })

  test('legacy .doc is refused as unsupported (FIL-01)', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    await assert.rejects(
      () =>
        extractor.extract(
          { bytes: LEGACY_DOC_BYTES, fileName: 'old-contract.doc' },
          { userId: 'user-1', limits: TEST_FILE_LIMITS }
        ),
      UnsupportedFileTypeException
    )
  })

  test('renamed executable is rejected by content sniffing (FIL-10)', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    await assert.rejects(
      () =>
        extractor.extract(
          { bytes: EXE_BYTES, fileName: 'contract.pdf', mimeType: 'application/pdf' },
          { userId: 'user-1', limits: TEST_FILE_LIMITS }
        ),
      FileTypeMismatchException
    )
  })

  test('zip-bomb-shaped XLSX is rejected from the central directory before parsing (FIL-11)', async ({
    assert,
  }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const bomb = zipBombPatched(await xlsxBytes(), 500 * 1024 * 1024)
    await assert.rejects(
      () =>
        extractor.extract(
          { bytes: bomb, fileName: 'ledger.xlsx' },
          { userId: 'user-1', limits: TEST_FILE_LIMITS }
        ),
      FileUnderstandingLimitException
    )
  })

  test('oversized extracted text is capped and flagged truncated (FIL-04)', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const result = await extractor.extract(
      { bytes: Buffer.from('x'.repeat(5000), 'utf8'), fileName: 'big.txt' },
      {
        userId: 'user-1',
        limits: { ...TEST_FILE_LIMITS, maxExtractedChars: 1000 },
      }
    )
    assert.isTrue(result.truncated)
    assert.equal(result.text.length, 1000)
    assert.isTrue(result.totalChars >= 5000)
  })

  test('forged central directory cannot smuggle inflated XLSX past the guard (K051 R8)', async ({
    assert,
  }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    // Declared sizes shrunk to 1 byte: the declared pre-filter passes,
    // so only runtime inflate counting can reject — and a limit error
    // (not a successful parse) proves the parser never ran.
    const forged = shrinkDeclaredUncompressed(await xlsxBytes(), 1)
    await assert.rejects(
      () =>
        extractor.extract(
          { bytes: forged, fileName: 'ledger.xlsx' },
          {
            userId: 'user-1',
            limits: { ...TEST_FILE_LIMITS, maxUncompressedBytes: 1024 },
          }
        ),
      FileUnderstandingLimitException
    )
  })

  test('PDF page selection is capped before extraction with truncated from totalPages (K051 R11)', async ({
    assert,
  }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    const result = await extractor.extract(
      {
        bytes: multiPagePdfBytes([
          'Alpha page one marker with enough text inside',
          'Beta page two marker with enough text inside',
          'Gamma page three marker with enough text inside',
        ]),
        fileName: 'multi.pdf',
        mimeType: 'application/pdf',
      },
      { userId: 'user-1', limits: { ...TEST_FILE_LIMITS, maxPdfPages: 2 } }
    )
    assert.equal(result.pageCount, 3)
    assert.isTrue(result.truncated)
    assert.include(result.text, 'Alpha page one marker')
    assert.include(result.text, 'Beta page two marker')
    assert.notInclude(result.text, 'Gamma page three marker')
  })

  test('scanned pages: render failure after a transcribed page keeps earlier pages, no whole-PDF fallback (K051 R12)', async ({
    assert,
  }) => {
    const gateway = new FakeVisionGateway()
    gateway.visionQueue = ['PAGE-ONE-VISION-TEXT']
    const extractor = new FileExtractorDispatcher(gateway, async (_bytes, page) => {
      if (page === 2) {
        throw new Error('render boom')
      }
      return PNG_1X1
    })
    const result = await extractor.extract(
      {
        bytes: multiPagePdfBytes(['', '']),
        fileName: 'scan2.pdf',
        mimeType: 'application/pdf',
      },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.deepEqual(result.scannedPages, [1, 2])
    assert.include(result.text, 'PAGE-ONE-VISION-TEXT')
    assert.equal(gateway.filePartCalls, 0)
  })

  test('scanned pages: vision error on a later page keeps earlier pages and never falls back (K051 R12)', async ({
    assert,
  }) => {
    const gateway = new FakeVisionGateway()
    gateway.visionQueue = ['PAGE-ONE-VISION-TEXT', new Error('vision provider down')]
    const extractor = new FileExtractorDispatcher(gateway, async () => PNG_1X1)
    const result = await extractor.extract(
      {
        bytes: multiPagePdfBytes(['', '']),
        fileName: 'scan2.pdf',
        mimeType: 'application/pdf',
      },
      { userId: 'user-1', limits: TEST_FILE_LIMITS }
    )
    assert.include(result.text, 'PAGE-ONE-VISION-TEXT')
    assert.equal(gateway.filePartCalls, 0)
    assert.equal(gateway.generateCalls.length, 2)
  })

  test('input over the byte cap is refused before parsing (FIL-11)', async ({ assert }) => {
    const extractor = new FileExtractorDispatcher(new FakeVisionGateway())
    await assert.rejects(
      () =>
        extractor.extract(
          { bytes: Buffer.from('hello world', 'utf8'), fileName: 'note.txt' },
          { userId: 'user-1', limits: { ...TEST_FILE_LIMITS, maxInputBytes: 4 } }
        ),
      FileUnderstandingLimitException
    )
  })
})
