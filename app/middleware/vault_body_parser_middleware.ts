import { BodyParserMiddleware } from '@adonisjs/bodyparser/bodyparser_middleware'
import type { BodyParserConfig } from '@adonisjs/bodyparser/types'
import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

/**
 * Vault upload body parsing with its own limit (K049-R9): the
 * global multipart cap stays 20mb for every other route; the vault
 * route is listed in `processManually` (so the global parser skips
 * it) and parses here with a 100mb ceiling — the vault service then
 * enforces the instance per-file cap before streaming (VLT-07).
 */
export default class VaultBodyParserMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const config = app.config.get<BodyParserConfig>('bodyparser')
    const parser = new BodyParserMiddleware({
      ...config,
      // The global parser skipped this route via processManually;
      // this instance must actually parse it (with the higher cap).
      multipart: { ...config.multipart, limit: '100mb', processManually: [] },
    })
    return parser.handle(ctx, next)
  }
}
