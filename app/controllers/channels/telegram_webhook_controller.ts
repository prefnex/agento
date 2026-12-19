import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { BotError } from 'grammy'
import TelegramIngestService from '#services/channels/telegram_ingest_service'
import InvalidWebhookSecretException from '#exceptions/channels/invalid_webhook_secret_exception'
import WebhookNotConfiguredException from '#exceptions/channels/webhook_not_configured_exception'

/**
 * Logs an ingest failure without leaking update content: a grammY
 * `BotError` wraps the full context (message text included), so only the
 * underlying error plus the update id/type are logged — never the wrapper.
 */
function logIngestFailure(error: unknown): void {
  if (error instanceof BotError) {
    const update = error.ctx.update
    const updateType = Object.keys(update).find((key) => key !== 'update_id') ?? 'unknown'
    logger
      .use('app')
      .error(
        { updateId: update.update_id, updateType, err: error.error },
        'Telegram webhook ingest failed; answering 500 for redelivery'
      )
    return
  }
  logger
    .use('app')
    .error({ err: error }, 'Telegram webhook ingest failed; answering 500 for redelivery')
}

/**
 * `POST /telegram/webhook` (CH-13): the machine endpoint Telegram posts
 * updates to. Registered outside the session/auth route groups and exempt
 * from CSRF (see `config/shield.ts`); authenticity is the secret token
 * header, verified in the ingest service before anything is persisted.
 * Answers an empty 200 as soon as the update is durably stored; any
 * persistence failure answers 500 so Telegram redelivers (24h window) —
 * the update is never queued in memory.
 */
@inject()
export default class TelegramWebhookController {
  constructor(private ingest: TelegramIngestService) {}

  async handle({ request, response }: HttpContext) {
    const secretHeader = request.header('x-telegram-bot-api-secret-token')

    try {
      await this.ingest.handleWebhook(request.body(), secretHeader)
    } catch (error) {
      if (error instanceof InvalidWebhookSecretException) {
        return response.status(401).send('')
      }
      if (error instanceof WebhookNotConfiguredException) {
        return response.status(503).send('')
      }
      logIngestFailure(error)
      return response.status(500).send('')
    }

    return response.status(200).send('')
  }
}
