import { chmod, lstat, mkdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sodium from 'libsodium-wrappers'
import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import { isPathInsideDirectory } from '#integrations/keys/key_wrapping'

const APP_ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Resolve `candidate` through the nearest existing ancestor, so symlinked
 * parents pointing inside the app folder are still caught before the file
 * (or its parent directories) exist.
 */
async function resolveThroughExistingAncestor(candidate: string): Promise<string> {
  const missing: string[] = []
  let current = candidate
  for (;;) {
    try {
      const real = await realpath(current)
      return missing.length > 0 ? join(real, ...missing.reverse()) : real
    } catch {
      const parent = dirname(current)
      if (parent === current) {
        return candidate
      }
      missing.push(basename(current))
      current = parent
    }
  }
}

export default class GenerateMasterKey extends BaseCommand {
  static commandName = 'master-key:generate'
  static description = 'Generate a new 32-byte master key file (base64 text) outside the app folder'
  static help = [
    'Writes 32 random bytes, encoded as base64 text, to the file given by --path.',
    'The file is created with mode 0400 on POSIX and is never printed.',
    'It must live outside the app folder; back it up apart from the database.',
    '',
    '{{ binaryName }} master-key:generate --path /home/user/.agento/master.key',
  ]

  static options: CommandOptions = {
    // Must run before any master key exists, so the app (and its boot-time
    // key check) is not started for this command.
    startApp: false,
  }

  @flags.string({
    description: 'Path of the master key file to create (must be outside the app folder)',
    required: true,
  })
  declare path: string

  async run() {
    try {
      if (!this.path?.trim()) {
        throw new Error('The --path flag is required: node ace master-key:generate --path <file>')
      }

      const resolved = resolve(this.path)
      const realAppRoot = await realpath(APP_ROOT).catch(() => APP_ROOT)
      const candidate = await resolveThroughExistingAncestor(resolved)

      if (isPathInsideDirectory(candidate, realAppRoot)) {
        throw new Error(
          `Refusing to write a master key inside the app folder: ${resolved} (choose a path outside the app folder and outside git)`
        )
      }

      const existing = await lstat(resolved).catch(() => undefined)
      if (existing) {
        throw new Error(`Refusing to overwrite an existing file: ${resolved}`)
      }

      await sodium.ready
      const key = sodium.randombytes_buf(32)
      const encoded = sodium.to_base64(key)

      await mkdir(dirname(resolved), { recursive: true })
      try {
        await writeFile(resolved, encoded, { encoding: 'utf8', mode: 0o400, flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error(`Refusing to overwrite an existing file: ${resolved}`)
        }
        throw error
      }

      if (process.platform === 'win32') {
        this.logger.warning(
          'Windows: file permissions (0400) were not enforced; restrict access to this file yourself'
        )
      } else {
        await chmod(resolved, 0o400)
      }

      this.logger.success(`Master key written to ${resolved}`)
      this.logger.warning(
        'Back this key up apart from the database and the application files: the key must be backed up apart from the database, or every user key it wraps is lost'
      )
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : 'Failed to generate master key')
      this.exitCode = 1
    }
  }
}
