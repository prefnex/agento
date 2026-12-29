import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import type { HttpContext } from '@adonisjs/core/http'
import type { VaultOpenedFile } from '#services/vault/vault_service'

/** Streams a decrypted file. Its name may hold letters a header can't, so those go encoded. */
export function streamVaultFile(
  { response }: HttpContext,
  { file, stream }: VaultOpenedFile,
  disposition: 'attachment' | 'inline'
) {
  const plainName = file.name.replaceAll(/[^\u0020-\u007E]|["\\]/g, '_')
  const encodedName = encodeURIComponent(file.name)
  response.header('content-type', file.mimeType)
  response.header('content-length', String(file.sizeBytes))
  response.header(
    'content-disposition',
    `${disposition}; filename="${plainName}"; filename*=UTF-8''${encodedName}`
  )
  response.header('cache-control', 'private, no-store')
  return response.stream(Readable.from(stream))
}

/** Streams the "download all" archive. `remove` runs even when the download is cut off. */
export function streamVaultArchive(
  { response }: HttpContext,
  path: string,
  remove: () => Promise<void>
) {
  response.header('content-type', 'application/zip')
  response.header('content-disposition', 'attachment; filename="vault-files.zip"')
  response.header('cache-control', 'private, no-store')
  const stream = createReadStream(path)
  stream.once('close', () => void remove())
  return response.stream(stream)
}
