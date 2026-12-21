import { renderPageAsImage } from 'unpdf'
import type AiGateway from '#contracts/ai_gateway'
import FileExtractor, {
  type FileExtractionResult,
  type FileExtractContext,
  type FileExtractInput,
} from '#contracts/file_extractor'
import FileUnderstandingLimitException from '#exceptions/vault/file_understanding_limit_exception'
import FileUnderstandingTimeoutException from '#exceptions/vault/file_understanding_timeout_exception'
import { extractDocxText } from '#integrations/files/docx_extractor'
import { sniffFileKind } from '#integrations/files/file_sniffer'
import { extractPdfText } from '#integrations/files/pdf_extractor'
import { extractPlainText } from '#integrations/files/plain_text_extractor'
import { extractSpreadsheetText } from '#integrations/files/spreadsheet_extractor'
import { VisionExtractor } from '#integrations/files/vision_extractor'

/** Renders one scanned PDF page to image bytes (canvas-gated, R12). */
export type ScannedPageRenderer = (bytes: Buffer, page: number) => Promise<Uint8Array>

async function defaultRenderPage(bytes: Buffer, page: number): Promise<Uint8Array> {
  return renderPageAsImage(bytes, page, { format: 'jpeg', quality: 0.8 })
}

/**
 * Content-routed extraction (T304 table, FIL-01/02/03/10/11): sniff
 * first, then parse locally where the type carries text, or read
 * through the vision gateway where it does not. Every path obeys
 * the same ceilings: input bytes refused before parsing, zip
 * containers runtime-counted before parsing, extracted text capped
 * with a truncation flag, and the AbortSignal checked between
 * pages/rows (K051 R4/R10 — synchronous library segments that
 * cannot observe the signal are bounded by those same caps).
 *
 * Scanned-page fallback (K051 R12): no `@napi-rs/canvas` dependency
 * in v1, so rendering is unavailable in practice and the whole-PDF
 * file-part vision call is the v1 path. When a renderer exists,
 * pages render one by one: a render failure before ANY page falls
 * back to the whole-PDF call once; after ≥1 page rendered, a failed
 * page (render or vision error) is skipped and transcribed pages
 * are KEPT. A vision error never triggers the whole-PDF fallback —
 * that would duplicate a paid call for content already transcribed.
 */
export default class FileExtractorDispatcher extends FileExtractor {
  async sniff(input: FileExtractInput) {
    return sniffFileKind(input)
  }
  private vision: VisionExtractor

  constructor(
    gateway: AiGateway,
    private renderPage: ScannedPageRenderer = defaultRenderPage
  ) {
    super()
    this.vision = new VisionExtractor(gateway)
  }

  async extract(
    input: FileExtractInput,
    context: FileExtractContext
  ): Promise<FileExtractionResult> {
    const { limits, signal } = context
    if (signal?.aborted) {
      throw new FileUnderstandingTimeoutException()
    }
    if (input.bytes.length > limits.maxInputBytes) {
      throw new FileUnderstandingLimitException('input size')
    }

    const sniffed = await sniffFileKind(input)
    switch (sniffed.kind) {
      case 'image': {
        if (context.skipVision) {
          return { kind: 'image', text: '', truncated: false, totalChars: 0 }
        }
        const text = await this.vision.readImage(context.userId, input.bytes, sniffed.mimeType)
        return this.capped('image', text, false)
      }
      case 'text': {
        return this.capped('text', extractPlainText(input.bytes), false, limits)
      }
      case 'docx': {
        const text = await extractDocxText(input.bytes, limits, signal)
        return this.capped('docx', text, false, limits)
      }
      case 'xlsx': {
        const extracted = await extractSpreadsheetText(input.bytes, limits, signal)
        return this.capped('xlsx', extracted.text, extracted.truncated, limits)
      }
      case 'pdf': {
        return this.extractPdf(input, context)
      }
    }
  }

  private async extractPdf(
    input: FileExtractInput,
    context: FileExtractContext
  ): Promise<FileExtractionResult> {
    const { limits, signal } = context
    const pdf = await extractPdfText(input.bytes, limits, signal)
    const parts: string[] = pdf.text ? [pdf.text] : []

    if (pdf.scannedPages.length > 0 && !context.skipVision) {
      const visionText = await this.readScannedPages(input, context, pdf.scannedPages)
      if (visionText) {
        parts.push(visionText)
      }
    }

    const combined = parts.join('\n\n')
    const result = this.capped('pdf', combined, pdf.truncated, limits)
    return {
      ...result,
      totalChars: Math.max(result.totalChars, combined.length),
      pageCount: pdf.pageCount,
      scannedPages: pdf.scannedPages,
    }
  }

  private async readScannedPages(
    input: FileExtractInput,
    context: FileExtractContext,
    scannedPages: readonly number[]
  ): Promise<string> {
    const rendered: string[] = []
    let renderedAny = false
    for (const page of scannedPages) {
      if (context.signal?.aborted) {
        throw new FileUnderstandingTimeoutException()
      }
      let image: Uint8Array | null = null
      try {
        image = await this.renderPage(input.bytes, page)
      } catch {
        image = null
      }
      if (image === null) {
        if (!renderedAny) {
          const text = await this.vision.readPdfFile(context.userId, input.bytes, input.fileName)
          return text ? `--- scanned pages (vision) ---\n${text}` : ''
        }
        continue
      }
      renderedAny = true
      try {
        const text = await this.vision.readImage(context.userId, Buffer.from(image), 'image/jpeg')
        if (text) {
          rendered.push(`--- page ${page} (scanned, vision) ---\n${text}`)
        }
      } catch {
        // Vision error on this page: mark failed by omission and
        // continue with the next page (R12 — never a duplicate
        // whole-PDF call after pages already transcribed).
        continue
      }
    }
    return rendered.join('\n\n')
  }

  private capped(
    kind: FileExtractionResult['kind'],
    text: string,
    truncated: boolean,
    limits?: FileExtractContext['limits']
  ): FileExtractionResult {
    if (!limits) {
      return { kind, text, truncated, totalChars: text.length }
    }
    if (text.length > limits.maxExtractedChars) {
      return {
        kind,
        text: text.slice(0, limits.maxExtractedChars),
        truncated: true,
        totalChars: text.length,
      }
    }
    return { kind, text, truncated, totalChars: text.length }
  }
}
