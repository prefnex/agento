import { fileTypeFromBuffer } from 'file-type'
import type { DetectedFileKind } from '#contracts/file_extractor'
import FileTypeMismatchException from '#exceptions/vault/file_type_mismatch_exception'
import UnsupportedFileTypeException from '#exceptions/vault/unsupported_file_type_exception'

/**
 * Content-based type detection (FIL-10): the type comes from the
 * bytes (`file-type`), never from the name alone. A name extension
 * or declared MIME type that disagrees with the sniffed content is
 * a typed mismatch rejection (the renamed-executable case); a
 * sniffed type outside the T304 table — legacy DOC included — is a
 * typed unsupported rejection (FIL-01). Plain text has no magic
 * bytes, so it is sniffed as valid UTF-8 with a low control-char
 * ratio, and only accepted where the name/MIME already claimed text
 * (binary content renamed to `.txt` must not slip through as text).
 */
export interface SniffedFile {
  kind: DetectedFileKind
  /** Canonical sniffed MIME type (for text, the declared one or text/plain). */
  mimeType: string
}

const EXT_TO_KIND: Record<string, DetectedFileKind> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  txt: 'text',
  csv: 'text',
  md: 'text',
  markdown: 'text',
}

const IMAGE_EXTS: Record<string, true> = { jpg: true, jpeg: true, png: true, webp: true }

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > fileName.lastIndexOf('/') && dot > fileName.lastIndexOf('\\') && dot >= 0
    ? fileName.slice(dot + 1).toLowerCase()
    : ''
}

function isTextLikeBytes(bytes: Buffer): boolean {
  const sample = bytes.subarray(0, 8192)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(sample)
  } catch {
    return false
  }
  let controls = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const allowed =
      code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)
    if (!allowed) {
      controls++
    }
  }
  return text.length > 0 && controls / text.length < 0.01
}

export async function sniffFileKind(input: {
  bytes: Buffer
  fileName: string
  mimeType?: string | null
}): Promise<SniffedFile> {
  const nameExt = extensionOf(input.fileName)
  const declaredMime = (input.mimeType ?? '').trim().toLowerCase()
  const declaredKind = EXT_TO_KIND[nameExt]

  const sniffed = await fileTypeFromBuffer(input.bytes)

  if (sniffed) {
    const ext = sniffed.ext.toLowerCase()
    let kind: DetectedFileKind | null = null
    if (ext === 'pdf') kind = 'pdf'
    else if (ext === 'docx') kind = 'docx'
    else if (ext === 'xlsx') kind = 'xlsx'
    else if (IMAGE_EXTS[ext] === true) kind = 'image'

    if (kind === null) {
      // A known unsupported binary (legacy .doc, .exe, .zip…) wearing a
      // supported name is a mismatch; honestly-named, it is unsupported.
      if (declaredKind !== undefined) {
        throw new FileTypeMismatchException()
      }
      throw new UnsupportedFileTypeException()
    }

    if (declaredKind !== undefined && declaredKind !== kind) {
      throw new FileTypeMismatchException()
    }
    if (
      declaredMime &&
      declaredMime !== 'application/octet-stream' &&
      !declaredMime.startsWith(`${kind}/`) &&
      declaredMime !== sniffed.mime
    ) {
      // Declared image/pdf/docx/xlsx MIME must agree with the sniffed
      // bytes (generic `application/*` family checks would let a
      // renamed binary through, so equality with the sniffed MIME —
      // or the same top-level family for images — is required).
      const mimeAgrees =
        kind === 'image' ? declaredMime.startsWith('image/') : declaredMime === sniffed.mime
      if (!mimeAgrees) {
        throw new FileTypeMismatchException()
      }
    }
    return { kind, mimeType: sniffed.mime }
  }

  // No magic bytes: plain text is the only no-signature supported kind.
  if (declaredKind === 'text' || declaredMime.startsWith('text/') || nameExt === '') {
    if (isTextLikeBytes(input.bytes)) {
      return { kind: 'text', mimeType: declaredMime || 'text/plain' }
    }
    if (declaredKind !== undefined || declaredMime.startsWith('text/')) {
      throw new FileTypeMismatchException()
    }
    throw new UnsupportedFileTypeException()
  }

  // A supported binary extension over signature-less bytes is a lie.
  if (declaredKind !== undefined) {
    throw new FileTypeMismatchException()
  }
  throw new UnsupportedFileTypeException()
}
