import FileTypeMismatchException from '#exceptions/vault/file_type_mismatch_exception'

/**
 * Plain passthrough for TXT/CSV/MD (T304): strict UTF-8 decode with
 * BOM stripping. Invalid UTF-8 under a text name is a mismatch
 * rejection — the sniffer already guessed text from a sample, so a
 * decode failure here means the bytes were never really text.
 */
export function extractPlainText(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
  } catch {
    throw new FileTypeMismatchException()
  }
}
