import { test } from '@japa/runner'
import { Bot, BotError } from 'grammy'
import type { Update } from 'grammy/types'
import TelegramAdapter from '#integrations/telegram/telegram_adapter'
import type { UnifiedInboundMessage } from '#contracts/channel_adapter'

/**
 * The `botInfo` is preset so `bot.handleUpdate` never calls `bot.init()`
 * (which would hit the Telegram API): the with-bot path stays hermetic.
 */
function makeBot(): Bot {
  return new Bot('test-token', {
    botInfo: {
      id: 999,
      is_bot: true,
      first_name: 'Agento Test',
      username: 'agento_test_bot',
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_guest_queries: false,
      supports_inline_queries: false,
      needs_inline_query_location: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
      has_topic_sidebar: false,
      can_manage_bots: false,
      supports_join_request_queries: false,
    },
  })
}

const textUpdate = {
  update_id: 42,
  message: {
    message_id: 501,
    from: { id: 424242, is_bot: false, first_name: 'Omar' },
    chat: { id: 424242, type: 'private' },
    date: 1797638000,
    text: 'hello via bot',
  },
} as Update

test.group('Telegram adapter with-bot path', () => {
  test('a handler failure rejects handleUpdate with BotError (the webhook 500 path)', async ({
    assert,
  }) => {
    const received: UnifiedInboundMessage[] = []
    const adapter = new TelegramAdapter(makeBot(), async (message) => {
      received.push(message)
      throw new Error('simulated persistence failure')
    })

    let caught: unknown
    try {
      await adapter.handleUpdate(textUpdate)
    } catch (error) {
      caught = error
    }

    // grammY wraps middleware errors in BotError and `handleUpdate`
    // rethrows it without invoking the bot.catch handler — that throw is
    // exactly what the webhook controller turns into a 500 (CH-13).
    assert.instanceOf(caught, BotError)
    if (!(caught instanceof BotError)) {
      throw new Error('expected handleUpdate to reject with BotError')
    }
    assert.include(String(caught.error), 'simulated persistence failure')
    assert.equal(received.length, 1)
    assert.equal(received[0].kind, 'text')
    assert.equal(received[0].text, 'hello via bot')
  })

  test('K060: a resolver-supplied bot gets its middleware attached on first use', async ({
    assert,
  }) => {
    const received: UnifiedInboundMessage[] = []
    const adapter = new TelegramAdapter(
      async () => makeBot(),
      async (message) => {
        received.push(message)
      }
    )

    await adapter.handleUpdate(textUpdate)

    assert.equal(received.length, 1)
    assert.equal(received[0].externalMessageId, '501')
    assert.equal(received[0].text, 'hello via bot')
  })

  test('R2: stopPolling stops the bot startPolling started, even after resolution swaps bots', async ({
    assert,
  }) => {
    const makePollingBot = () => {
      const state = { started: false, stopped: false }
      const bot = {
        start: async () => {
          state.started = true
        },
        stop: async () => {
          state.stopped = true
        },
        isRunning: () => state.started && !state.stopped,
        use: () => undefined,
        catch: () => undefined,
      } as unknown as Bot
      return { bot, state }
    }

    const first = makePollingBot()
    const second = makePollingBot()
    let current: Bot | null = first.bot
    const adapter = new TelegramAdapter(
      async () => current,
      async () => undefined
    )

    await adapter.startPolling()
    assert.isTrue(first.state.started)

    // Dashboard token change: later resolutions now yield the new bot.
    current = second.bot
    await adapter.initBotInfo()

    await adapter.stopPolling()
    assert.isTrue(first.state.stopped)
    assert.isFalse(second.state.stopped)
  })

  test('a successful handler resolves and receives the normalized update', async ({ assert }) => {
    const received: UnifiedInboundMessage[] = []
    const adapter = new TelegramAdapter(makeBot(), async (message) => {
      received.push(message)
    })

    await adapter.handleUpdate(textUpdate)

    assert.equal(received.length, 1)
    assert.equal(received[0].externalMessageId, '501')
    assert.equal(received[0].channel, 'telegram')
  })
})
