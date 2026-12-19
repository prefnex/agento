import ExcelJS from 'exceljs'
import type { FileUnderstandingLimits } from '#contracts/file_extractor'
import FileUnderstandingTimeoutException from '#exceptions/vault/file_understanding_timeout_exception'
import { assertZipInflatesWithinLimits, assertZipWithinLimits } from '#integrations/files/zip_guard'

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('')
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text
    }
    if ('result' in value) {
      return cellText(value.result as ExcelJS.CellValue)
    }
    return ''
  }
  return String(value)
}

/**
 * XLSX → text via `exceljs` (T304): each sheet becomes a headed
 * TSV block (cells tab-joined, rows newline-joined), capped by the
 * sheet/row limits; excess sheets or rows set `truncated`. The zip
 * guard runs before the workbook parses (FIL-11); formulas are read
 * as their cached results, never evaluated (FIL-12).
 */
export async function extractSpreadsheetText(
  bytes: Buffer,
  limits: FileUnderstandingLimits,
  signal?: AbortSignal
): Promise<{ text: string; truncated: boolean }> {
  assertZipWithinLimits(bytes, limits)
  await assertZipInflatesWithinLimits(bytes, limits, signal)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer)

  let truncated = false
  // Streaming memory bound (K051 R4): accumulation stops at the
  // extracted-char cap mid-walk; the inflate guard bounds the
  // source, this bounds what the model-facing text can become.
  let accumulatedChars = 0
  const blocks: string[] = []
  let sheetIndex = 0
  workbook.eachSheet((sheet) => {
    sheetIndex++
    if (sheetIndex > limits.maxSheets) {
      truncated = true
      return
    }
    const lines: string[] = [`## Sheet: ${sheet.name}`]
    let rowIndex = 0
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (signal?.aborted) {
        throw new FileUnderstandingTimeoutException()
      }
      rowIndex++
      if (rowIndex > limits.maxRowsPerSheet) {
        truncated = true
        return
      }
      const values = (row.values as ExcelJS.CellValue[]).slice(1)
      const line = values.map(cellText).join('\t')
      accumulatedChars += line.length
      if (accumulatedChars > limits.maxExtractedChars) {
        truncated = true
        return
      }
      lines.push(line)
    })
    blocks.push(lines.join('\n'))
  })

  return { text: blocks.join('\n\n'), truncated }
}
