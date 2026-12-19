/**
 * Downloads one Telegram file by its `file_id` (FIL-20/30): the bot
 * token resolves the file path via `getFile`, then the bytes stream
 * from the Bot API file host. Bytes live in memory for the call
 * only — services decide what temp retention applies. The 20MB
 * ceiling is enforced by the caller before download (FIL-30) and
 * again here against the streamed length.
 */
export default abstract class TelegramFileDownloader {
  abstract download(fileId: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer>
}
