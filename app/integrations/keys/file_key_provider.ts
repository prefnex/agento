import { readFileSync, realpathSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import logger from '@adonisjs/core/services/logger'
import KeyProvider from '#contracts/key_provider'
import {
  decodeMasterKey,
  isPathInsideDirectory,
  unwrapKeyWithMasterKey,
  wrapKeyWithMasterKey,
} from '#integrations/keys/key_wrapping'
import type { WrappedKey } from '#contracts/key_provider'

export interface FileKeyProviderLogger {
  warn(message: string): void
}

export interface FileKeyProviderOptions {
  /** Application root the key file must live outside of (ENC-05). */
  appRoot?: string
  logger?: FileKeyProviderLogger
}

/**
 * Reads the master key once, at construction, from a file that must live
 * outside the app folder and outside git (ENC-05).
 *
 * The file holds the base64 text form of the 32-byte key (see
 * `key_wrapping.ts`); `node ace master-key:generate --path <file>` writes
 * that format. On POSIX the file must be mode 0400 and owned by the process
 * user, or construction refuses. On Windows those checks are skipped
 * (K007-Q2) and a warning is logged that permissions were not verified; the
 * outside-the-app-folder check runs on every platform.
 */
export default class FileKeyProvider extends KeyProvider {
  readonly name = 'file'

  private readonly masterKey: Uint8Array

  constructor(keyPath: string | undefined, options: FileKeyProviderOptions = {}) {
    super()
    if (!keyPath?.trim()) {
      throw new Error(
        'MASTER_KEY_PATH is not set: with KEY_PROVIDER=file it must point to a master key file outside the app folder (generate one with: node ace master-key:generate --path <file>)'
      )
    }

    let realPath: string
    try {
      realPath = realpathSync(keyPath)
    } catch {
      throw new Error(
        `MASTER_KEY_PATH points to a file that cannot be read: ${keyPath} (generate one with: node ace master-key:generate --path <file>)`
      )
    }

    const appRoot = options.appRoot ?? fileURLToPath(new URL('../../../', import.meta.url))
    let realAppRoot = appRoot
    try {
      realAppRoot = realpathSync(appRoot)
    } catch {
      // Fall through with the unresolved root; the comparison below still
      // refuses paths under it on a best-effort basis.
    }
    if (isPathInsideDirectory(realPath, realAppRoot)) {
      throw new Error(
        `MASTER_KEY_PATH is inside the app folder: ${keyPath} must live outside the app folder and outside git`
      )
    }

    const stats = statSync(realPath)
    if (!stats.isFile()) {
      throw new Error(`MASTER_KEY_PATH does not point to a file: ${keyPath}`)
    }

    if (process.platform === 'win32') {
      const message = `Master key file permissions were not verified on Windows: ${keyPath} (expected mode 0400 owned by the process user on POSIX)`
      // The imported Adonis logger is only bound after the app has booted, so
      // during the boot-time check the provider passes a container-resolved
      // logger; fall back to console if neither is available yet.
      const log = options.logger ?? logger?.use('app')
      if (log) {
        log.warn(message)
      } else {
        console.warn(message)
      }
    } else {
      if ((stats.mode & 0o077) !== 0) {
        throw new Error(
          `MASTER_KEY_PATH file permissions are wider than 0400: ${keyPath} (chmod 400 it; the app refuses to start otherwise)`
        )
      }
      if (typeof process.getuid === 'function' && stats.uid !== process.getuid()) {
        throw new Error(
          `MASTER_KEY_PATH file is owned by another user: ${keyPath} (the app refuses to start otherwise)`
        )
      }
    }

    this.masterKey = decodeMasterKey(readFileSync(realPath, 'utf8'), 'MASTER_KEY_PATH')
  }

  wrapKey(key: Uint8Array): Promise<WrappedKey> {
    return wrapKeyWithMasterKey(this.masterKey, this.name, key)
  }

  unwrapKey(wrapped: WrappedKey): Promise<Uint8Array> {
    return unwrapKeyWithMasterKey(this.masterKey, wrapped)
  }
}
