/**
 * The file-reading seam (T304): every caller that needs text out of
 * an untrusted file talks only to this contract and never knows
 * which library parsed it. Implementations live in
 * `app/integrations/files/` (ARC-21: services take the contract,
 * providers bind it) and route by content-sniffed kind: local
 * extraction (`unpdf`/`mammoth`/`exceljs`/plain passthrough) for
 * text-bearing types, a vision-capable gateway model for images and
 * scanned PDF pages (FIL-03).
 *
 * Limits travel per call: the understanding service resolves them
 * from instance settings and hands them in, so extractors stay pure
 * functions of (bytes, limits) and unit tests can pin small caps.
 */
export type DetectedFileKind = 'pdf' | 'docx' | 'xlsx' | 'image' | 'text'

export interface FileUnderstandingLimits {
  /** Hard input ceiling before any parser runs (FIL-11). */
  maxInputBytes: number
  /** Extracted-text ceiling; longer text is truncated + flagged (FIL-04). */
  maxExtractedChars: number
  /** PDF pages read per file (FIL-04). */
  maxPdfPages: number
  /** Spreadsheet sheets read per file. */
  maxSheets: number
  /** Rows read per sheet. */
  maxRowsPerSheet: number
  /** A PDF page with fewer extracted chars is scanned → vision (FIL-02). */
  scannedPageMinChars: number
  /** Chars of extracted text sent to the summary model per call (FIL-04). */
  summaryInputChars: number
  /** Whole-extraction budget; the caller races handlers against it (FIL-11). */
  timeoutMs: number
  /** Declared-uncompressed ceiling for zip containers (FIL-11 zip-bomb guard). */
  maxUncompressedBytes: number
  /** Entry-count ceiling for zip containers (FIL-11 zip-bomb guard). */
  maxZipEntries: number
  /** Chat temp-attachment retention window (FIL-20), in minutes. */
  chatTempTtlMinutes: number
}

export interface FileExtractInput {
  bytes: Buffer
  fileName: string
  mimeType?: string | null
}

export interface FileExtractContext {
  userId: string
  limits: FileUnderstandingLimits
  /** Aborts cooperative segments (page/row loops); checks are per-item. */
  signal?: AbortSignal
  /**
   * Text-only read (K051 R13): images and scanned PDF pages return
   * empty text instead of a fresh vision call — the saved summary
   * serves those types on re-read.
   */
  skipVision?: boolean
}

export interface FileExtractionResult {
  kind: DetectedFileKind
  /** Extracted (and possibly vision-derived) text, capped at the limit. */
  text: string
  /** True when the source held more text than the cap kept (FIL-04). */
  truncated: boolean
  /** Full extracted length before capping (for partial-read notices). */
  totalChars: number
  pageCount?: number
  /** 1-based PDF pages whose text fell below the FIL-02 threshold. */
  scannedPages?: readonly number[]
}

export default abstract class FileExtractor {
  /**
   * Sniff → parse → (vision where needed). Throws the typed vault
   * exceptions for unsupported/mismatched/limit-breaching inputs;
   * never returns partial garbage as success.
   */
  abstract extract(
    input: FileExtractInput,
    context: FileExtractContext
  ): Promise<FileExtractionResult>

  /**
   * Content-only type check (K090): the same sniff the extractor
   * runs first, exposed for callers that must refuse a file BEFORE
   * storing anything (web-chat uploads). Throws the same typed
   * mismatch/unsupported exceptions.
   */
  abstract sniff(input: FileExtractInput): Promise<{ kind: DetectedFileKind; mimeType: string }>
}
