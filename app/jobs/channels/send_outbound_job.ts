import vine from '@vinejs/vine'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'

/**
 * Outbound channel message (K035 contract, K036 delivery): the payload a
 * link-code redeem or reply enqueues through the outbox so the actual
 * send happens outside the ingest/dashboard transaction (DAC-22). K036
 * replaces the placeholder handler with the real Telegram send; the
 * definition (name, queue, payload) is the contract it builds on.
 */
export const sendOutboundJob = defineJob({
  name: 'channel.telegram.outbound',
  queue: 'outbound',
  version: 1,
  payload: vine.create({
    channel: vine.string().trim().minLength(1),
    externalChatId: vine.string().trim().minLength(1),
    text: vine.string().trim().minLength(1),
    kind: vine.enum(['link_result']).optional(),
  }),
  async handle(data) {
    // K036 replaces this placeholder with the real send. Warn (not debug)
    // so an undelivered outbound message is visible in logs until then;
    // only routing fields are logged, never the message text.
    logger
      .use('app')
      .warn(
        { channel: data.channel, externalChatId: data.externalChatId, kind: data.kind ?? null },
        'Channel outbound job received; real delivery lands in K036'
      )
  },
})
