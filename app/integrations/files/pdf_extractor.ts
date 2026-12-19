import { extractText, getDocumentProxy } from 'unpdf'
import type { FileUnderstandingLimits } from '#contracts/file_extractor'
import FileUnderstandingTimeoutException from '#exceptions/vault/file_understanding_timeout_exception'

export interface PdfExtraction {
  /** Text of the non-scanned pages, page-marked and uncapped. */
  text: string
  totalChars: number
  pageCount: number
  /** 1-based pages under the FIL-02 threshold (scanned → vision). */
  scannedPages: number[]
  pagesRead: number
  truncated: boolean
}

/**
 * PDF text extraction via `unpdf` (T304): per-page text, with pages
 * under the FIL-02 char threshold routed to the vision path by the
 * dispatcher (scanned pages carry no usable text layer). The page
 * count is read from the document proxy FIRST and the extraction is
 * capped to the FIL-04 page selection up front (K051 R11) — a
 * 10k-page file never parses beyond the cap; `truncated` derives
 * from totalPages vs the selected range.
 */
export async function extractPdfText(
  bytes: Buffer,
  limits: FileUnderstandingLimits,
  signal?: AbortSignal
): Promise<PdfExtraction> {
  // Copy for the proxy: pdf.js takes ownership (detaches) the buffer
  // it is handed, and the capped extraction below needs its own.
  const proxy = await getDocumentProxy(new Uint8Array(bytes))
  let pageCount: number
  try {
    pageCount = proxy.numPages
  } finally {
    // unpdf's bundled proxy types omit loadingTask; withDocument
    // destroys exactly this handle at runtime.
    const loadingTask = (proxy as unknown as { loadingTask?: { destroy?: () => Promise<void> } })
      .loadingTask
    await loadingTask?.destroy?.().catch(() => undefined)
  }
  const pagesRead = Math.min(pageCount, limits.maxPdfPages)
  const truncated = pagesRead < pageCount
  const selected =
    pagesRead < pageCount
      ? Array.from({ length: pagesRead }, (_value, index) => index + 1)
      : undefined
  const result = await extractText(bytes, { mergePages: false, pages: selected })
  const pageTexts = result.text

  const scannedPages: number[] = []
  const parts: string[] = []
  for (let index = 0; index < pagesRead; index++) {
    if (signal?.aborted) {
      throw new FileUnderstandingTimeoutException()
    }
    const pageText = pageTexts[index] ?? ''
    if (pageText.trim().length < limits.scannedPageMinChars) {
      scannedPages.push(index + 1)
      continue
    }
    parts.push(`--- page ${index + 1} ---\n${pageText.trim()}`)
  }

  const text = parts.join('\n\n')
  return { text, totalChars: text.length, pageCount, scannedPages, pagesRead, truncated }
}
