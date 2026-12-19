import { extractRawText } from 'mammoth'
import type { FileUnderstandingLimits } from '#contracts/file_extractor'
import { assertZipInflatesWithinLimits, assertZipWithinLimits } from '#integrations/files/zip_guard'

/**
 * DOCX text via `mammoth` raw-text extraction (T304). The zip guard
 * runs first (FIL-11): a bomb-shaped container is rejected from its
 * central directory before mammoth inflates anything. Macros and
 * embedded parts are never executed — mammoth reads document XML
 * only (FIL-12).
 */
export async function extractDocxText(
  bytes: Buffer,
  limits: FileUnderstandingLimits,
  signal?: AbortSignal
): Promise<string> {
  assertZipWithinLimits(bytes, limits)
  await assertZipInflatesWithinLimits(bytes, limits, signal)
  const result = await extractRawText({ buffer: bytes })
  return result.value
}
