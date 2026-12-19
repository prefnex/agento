import TelegramFileDownloader from '#contracts/telegram_file_downloader'
import FileUnderstandingLimitException from '#exceptions/vault/file_understanding_limit_exception'

/**
 * Bot-API backed {@link TelegramFileDownloader}: `getFile` resolves
 * the `file_path`, then the file bytes download from
 * `https://api.telegram.org/file/bot<token>/<file_path>`. The token
 * comes from a resolver (dashboard token first, env second — the
 * TelegramConfigService posture) and never appears in errors or
 * logs. Streaming aborts past `maxBytes` (FIL-30's 20MB at the
 * service layer) so a lying size header cannot OOM the worker.
 */
export type TelegramBotTokenResolver = () => Promise<string | null>

export default class TelegramFileFetcher extends TelegramFileDownloader {
  constructor(
    private resolveToken: TelegramBotTokenResolver,
    private fetchImpl: typeof fetch = fetch
  ) {
    super()
  }

  async download(fileId: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
    const token = await this.resolveToken()
    if (!token) {
      throw new Error('Telegram bot token is not configured')
    }

    const resolved = await this.fetchImpl(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal }
    )
    if (!resolved.ok) {
      throw new Error('Telegram getFile failed')
    }
    const payload = (await resolved.json()) as {
      ok?: boolean
      result?: { file_path?: string }
    }
    const filePath = payload.result?.file_path
    if (!payload.ok || !filePath) {
      throw new Error('Telegram getFile returned no file path')
    }

    const fileResponse = await this.fetchImpl(
      `https://api.telegram.org/file/bot${token}/${filePath}`,
      { signal }
    )
    if (!fileResponse.ok || !fileResponse.body) {
      throw new Error('Telegram file download failed')
    }

    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of fileResponse.body) {
      const buffer = Buffer.from(chunk as Uint8Array)
      total += buffer.length
      if (total > maxBytes) {
        throw new FileUnderstandingLimitException('input size')
      }
      chunks.push(buffer)
    }
    return Buffer.concat(chunks)
  }
}
