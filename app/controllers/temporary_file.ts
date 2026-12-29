import { createReadStream } from 'node:fs'
import type { HttpContext } from '@adonisjs/core/http'

export const EXPORT_FILE = { name: 'agento-export.json', type: 'application/json' }
export const VAULT_ARCHIVE = { name: 'vault-files.zip', type: 'application/zip' }
const VAULT_KEY_FILE = { name: 'agento-vault-key.json', type: 'application/json; charset=utf-8' }

function describe({ response }: HttpContext, file: { name: string; type: string }) {
  response.header('content-type', file.type)
  response.header('content-disposition', `attachment; filename="${file.name}"`)
  response.header('cache-control', 'private, no-store')
}

/** Streams a file made for one download. `remove` runs even when the download is cut off. */
export function streamTemporaryFile(
  ctx: HttpContext,
  path: string,
  file: { name: string; type: string },
  remove: () => Promise<void>
) {
  describe(ctx, file)
  const stream = createReadStream(path)
  stream.once('close', () => void remove())
  return ctx.response.stream(stream)
}

/** The user's vault key. This answer is the only place it exists outside the server (VLT-22). */
export function sendVaultKey(ctx: HttpContext, bundle: object) {
  describe(ctx, VAULT_KEY_FILE)
  return ctx.response.send(JSON.stringify(bundle, null, 2))
}
