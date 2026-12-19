import { test } from '@japa/runner'
import { GrammyError, HttpError, type Bot, type Context } from 'grammy'
import TelegramSender, { classifyTelegramError } from '#integrations/telegram/telegram_sender'
import { PermanentChannelError, TransientChannelError } from '#contracts/channel_sender'

interface RecordedApiCall {
  method: string
  args: unknown[]
}

function fakeBot(calls: RecordedApiCall[]): Bot<Context> {
  const api = {
    async sendMessage(chatId: unknown, text: unknown, other?: unknown) {
      calls.push({ method: 'sendMessage', args: [chatId, text, other] })
      return { message_id: 4242 }
    },
    async editMessageText(chatId: unknown, messageId: unknown, text: unknown, other?: unknown) {
      calls.push({ method: 'editMessageText', args: [chatId, messageId, text, other] })
      return true
    },
    async sendChatAction(chatId: unknown, action: unknown) {
      calls.push({ method: 'sendChatAction', args: [chatId, action] })
      return true
    },
    async deleteMessage(chatId: unknown, messageId: unknown) {
      calls.push({ method: 'deleteMessage', args: [chatId, messageId] })
      return true
    },
  }
  return { api } as unknown as Bot<Context>
}

function grammyError(errorCode: number, retryAfter?: number): GrammyError {
  return new GrammyError(
    `Call failed (${errorCode})`,
    {
      ok: false,
      error_code: errorCode,
      description: 'test description',
      parameters: retryAfter !== undefined ? { retry_after: retryAfter } : undefined,
    },
    'sendMessage',
    {}
  )
}

test.group('Telegram sender (K036)', () => {
  test('sendText renders buttons as an inline keyboard and maps replyTo', async ({ assert }) => {
    const calls: RecordedApiCall[] = []
    const sender = new TelegramSender(fakeBot(calls))

    const result = await sender.sendText('777', 'Pick one', {
      buttons: [
        { label: 'Approve', callbackData: 'approve:1' },
        { label: 'Site', url: 'https://example.test/approvals/1' },
      ],
      replyToExternalId: '55',
    })

    assert.equal(result.externalMessageId, '4242')
    assert.lengthOf(calls, 1)
    assert.equal(calls[0].method, 'sendMessage')
    assert.deepEqual([calls[0].args[0], calls[0].args[1]], ['777', 'Pick one'])
    const other = calls[0].args[2] as {
      reply_to_message_id?: number
      reply_markup?: { inline_keyboard: unknown[][] }
    }
    assert.equal(other.reply_to_message_id, 55)
    assert.deepEqual(other.reply_markup?.inline_keyboard, [
      [
        { text: 'Approve', callback_data: 'approve:1' },
        { text: 'Site', url: 'https://example.test/approvals/1' },
      ],
    ])
  })

  test('editText, sendTyping and deleteMessage map to the grammY calls', async ({ assert }) => {
    const calls: RecordedApiCall[] = []
    const sender = new TelegramSender(fakeBot(calls))

    await sender.editText('777', '4242', 'updated', {
      buttons: [{ label: 'OK', callbackData: 'ok' }],
    })
    await sender.sendTyping('777')
    await sender.deleteMessage('777', '4242')

    assert.deepEqual(
      calls.map((call) => call.method),
      ['editMessageText', 'sendChatAction', 'deleteMessage']
    )
    assert.deepEqual(calls[0].args.slice(0, 3), ['777', 4242, 'updated'])
    assert.deepEqual(calls[1].args, ['777', 'typing'])
    assert.deepEqual(calls[2].args, ['777', 4242])
  })

  test('R6: a label-only or ambiguous button is permanent invalid_buttons, never label-as-callback', async ({
    assert,
  }) => {
    const calls: RecordedApiCall[] = []
    const sender = new TelegramSender(fakeBot(calls))

    for (const buttons of [
      [{ label: 'Approve' }],
      [{ label: 'Approve', callbackData: 'a', url: 'https://example.test' }],
    ]) {
      let caught: unknown
      try {
        await sender.sendText('777', 'hello', { buttons })
      } catch (error) {
        caught = error
      }
      assert.instanceOf(caught, PermanentChannelError)
      assert.equal((caught as PermanentChannelError).reason, 'invalid_buttons')
    }
    assert.lengthOf(calls, 0)
  })

  test('K060: a resolver bot that appears after construction is used (dashboard token, no restart)', async ({
    assert,
  }) => {
    const calls: RecordedApiCall[] = []
    let bot: Bot<Context> | null = null
    const sender = new TelegramSender(async () => bot)

    // No token yet: not_configured, exactly like the env-only boot.
    let caught: unknown
    try {
      await sender.sendText('777', 'hello')
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, PermanentChannelError)
    assert.equal((caught as PermanentChannelError).reason, 'not_configured')

    // The dashboard token lands: the same sender instance now sends.
    bot = fakeBot(calls)
    const result = await sender.sendText('777', 'hello after save')
    assert.equal(result.externalMessageId, '4242')
    assert.deepEqual(
      calls.map((call) => call.method),
      ['sendMessage']
    )
  })

  test('without a bot token every send is a permanent not_configured failure', async ({
    assert,
  }) => {
    const sender = new TelegramSender(null)
    let caught: unknown
    try {
      await sender.sendText('777', 'hello')
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, PermanentChannelError)
    assert.equal((caught as PermanentChannelError).reason, 'not_configured')
  })

  test('classification: 429 retry_after is transient with milliseconds, 5xx and network transient, 4xx permanent', async ({
    assert,
  }) => {
    const rateLimited = classifyTelegramError(grammyError(429, 7))
    assert.instanceOf(rateLimited, TransientChannelError)
    assert.equal((rateLimited as TransientChannelError).retryAfterMs, 7000)
    assert.equal((rateLimited as TransientChannelError).code, 429)

    const serverError = classifyTelegramError(grammyError(502))
    assert.instanceOf(serverError, TransientChannelError)
    assert.equal((serverError as TransientChannelError).code, 502)

    const blocked = classifyTelegramError(grammyError(403))
    assert.instanceOf(blocked, PermanentChannelError)
    assert.equal((blocked as PermanentChannelError).code, 403)

    const chatGone = classifyTelegramError(grammyError(400))
    assert.instanceOf(chatGone, PermanentChannelError)

    const network = classifyTelegramError(new HttpError('fetch failed', new Error('ECONNRESET')))
    assert.instanceOf(network, TransientChannelError)
  })
})
