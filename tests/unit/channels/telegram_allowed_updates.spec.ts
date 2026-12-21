import { test } from '@japa/runner'
import { Bot } from 'grammy'
import TelegramAdapter from '#integrations/telegram/telegram_adapter'
import GrammyTelegramWebhookClient from '#integrations/telegram/telegram_webhook_client'

/**
 * K084 / CH-24: `message_reaction` is opt-in at Telegram, so both the
 * polling loop and the webhook registration must ask for it, or user
 * reactions never arrive.
 */
test.group('Telegram allowed_updates (K084)', () => {
  test('K084 AC8: polling requests message, callback_query and message_reaction', async ({
    assert,
  }) => {
    let startOptions: { allowed_updates?: readonly string[] } | undefined
    const bot = {
      start: async (options: { allowed_updates?: readonly string[] }) => {
        startOptions = options
      },
      stop: async () => undefined,
      isRunning: () => false,
      use: () => undefined,
      catch: () => undefined,
    } as unknown as Bot
    const adapter = new TelegramAdapter(
      async () => bot,
      async () => undefined
    )

    await adapter.startPolling()

    assert.sameMembers(
      [...(startOptions?.allowed_updates ?? [])],
      ['message', 'callback_query', 'message_reaction']
    )
  })

  test('K084 AC8: setWebhook requests message, callback_query and message_reaction', async ({
    assert,
  }) => {
    const requests: Array<{ method: string; payload: Record<string, unknown> }> = []
    class RecordingClient extends GrammyTelegramWebhookClient {
      protected createBot(token: string): Bot {
        const bot = new Bot(token)
        // Intercepts every API call: nothing reaches Telegram.
        bot.api.config.use(async (_prev, method, payload) => {
          requests.push({ method, payload: payload as Record<string, unknown> })
          return { ok: true, result: true } as never
        })
        return bot
      }
    }

    await new RecordingClient().setWebhook('123:test-token', {
      url: 'https://example.test/telegram/webhook',
      secretToken: 'secret',
    })

    assert.lengthOf(requests, 1)
    assert.equal(requests[0].method, 'setWebhook')
    assert.sameMembers(requests[0].payload.allowed_updates as string[], [
      'message',
      'callback_query',
      'message_reaction',
    ])
  })
})
