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
    async sendMessageDraft(chatId: unknown, draftId: unknown, text: unknown, other?: unknown) {
      calls.push({ method: 'sendMessageDraft', args: [chatId, draftId, text, other] })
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

function grammyError(
  errorCode: number,
  retryAfter?: number,
  description = 'test description'
): GrammyError {
  return new GrammyError(
    `Call failed (${errorCode})`,
    {
      ok: false,
      error_code: errorCode,
      description,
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

  test('K088: sendText, editText, and sendDraft send converted HTML with parse_mode HTML', async ({
    assert,
  }) => {
    const calls: RecordedApiCall[] = []
    const sender = new TelegramSender(fakeBot(calls))

    await sender.sendText('777', '**Bold** and `code`', { replyToExternalId: '12' })
    await sender.editText('777', '4242', '*Edited* [link](https://example.test)')
    await sender.sendDraft('777', 9, 'Streaming **done**')

    assert.deepEqual(
      calls.map((call) => call.method),
      ['sendMessage', 'editMessageText', 'sendMessageDraft']
    )

    assert.equal(calls[0].args[1], '<b>Bold</b> and <code>code</code>')
    assert.equal((calls[0].args[2] as { parse_mode?: string }).parse_mode, 'HTML')
    assert.equal((calls[0].args[2] as { reply_to_message_id?: number }).reply_to_message_id, 12)

    assert.equal(calls[1].args[2], '<i>Edited</i> <a href="https://example.test">link</a>')
    assert.equal((calls[1].args[3] as { parse_mode?: string }).parse_mode, 'HTML')

    assert.deepEqual(calls[2].args, [777, 9, 'Streaming <b>done</b>', { parse_mode: 'HTML' }])
  })

  test('K088 (MDR-05): entity-parse rejection resends original plain text without parse_mode and logs warn', async ({
    assert,
  }) => {
    const calls: RecordedApiCall[] = []
    const warnings: Array<{ meta: Record<string, unknown>; message: string }> = []
    const failOnce = new Set(['sendMessage', 'editMessageText', 'sendMessageDraft'])
    const entityError = grammyError(
      400,
      undefined,
      "Bad Request: can't parse entities: Can't find end tag"
    )

    const bot = {
      api: {
        async sendMessage(chatId: unknown, text: unknown, other?: unknown) {
          calls.push({ method: 'sendMessage', args: [chatId, text, other] })
          if (failOnce.delete('sendMessage')) {
            throw entityError
          }
          return { message_id: 9001 }
        },
        async editMessageText(chatId: unknown, messageId: unknown, text: unknown, other?: unknown) {
          calls.push({ method: 'editMessageText', args: [chatId, messageId, text, other] })
          if (failOnce.delete('editMessageText')) {
            throw entityError
          }
          return true
        },
        async sendMessageDraft(chatId: unknown, draftId: unknown, text: unknown, other?: unknown) {
          calls.push({ method: 'sendMessageDraft', args: [chatId, draftId, text, other] })
          if (failOnce.delete('sendMessageDraft')) {
            throw entityError
          }
          return true
        },
      },
    } as unknown as Bot<Context>

    const sender = new TelegramSender(bot, {
      warn(meta, message) {
        warnings.push({ meta, message })
      },
    })

    const sendRaw = '**Hello** secret-body'
    const sendResult = await sender.sendText('777', sendRaw, {
      buttons: [{ label: 'OK', callbackData: 'ok' }],
      replyToExternalId: '10',
    })
    assert.equal(sendResult.externalMessageId, '9001')

    const editRaw = '*Edited* secret-edit'
    await sender.editText('777', '9001', editRaw, {
      buttons: [{ label: 'Done', callbackData: 'done' }],
    })

    const draftRaw = '`Draft` secret-draft'
    await sender.sendDraft('777', 3, draftRaw)

    assert.lengthOf(calls, 6)

    // sendMessage: HTML attempt -> plain fallback preserving reply_markup & reply_to_message_id
    assert.equal(calls[0].args[1], '<b>Hello</b> secret-body')
    assert.equal((calls[0].args[2] as { parse_mode?: string }).parse_mode, 'HTML')
    assert.equal(calls[1].args[1], sendRaw)
    assert.isUndefined((calls[1].args[2] as { parse_mode?: string }).parse_mode)
    assert.equal((calls[1].args[2] as { reply_to_message_id?: number }).reply_to_message_id, 10)
    assert.isDefined((calls[1].args[2] as { reply_markup?: unknown }).reply_markup)

    // editMessageText: HTML attempt -> plain fallback preserving reply_markup
    assert.equal(calls[2].args[2], '<i>Edited</i> secret-edit')
    assert.equal((calls[2].args[3] as { parse_mode?: string }).parse_mode, 'HTML')
    assert.equal(calls[3].args[2], editRaw)
    assert.isUndefined((calls[3].args[3] as { parse_mode?: string }).parse_mode)
    assert.isDefined((calls[3].args[3] as { reply_markup?: unknown }).reply_markup)

    // sendMessageDraft: HTML attempt -> plain fallback with no parse_mode
    assert.deepEqual(calls[4].args, [
      777,
      3,
      '<code>Draft</code> secret-draft',
      { parse_mode: 'HTML' },
    ])
    assert.deepEqual(calls[5].args, [777, 3, draftRaw, undefined])

    // Warn logged once per fallback, without leaking message content (SCR-05)
    assert.lengthOf(warnings, 3)
    assert.deepEqual(
      warnings.map((w) => w.meta.method),
      ['sendMessage', 'editMessageText', 'sendMessageDraft']
    )
    for (const warning of warnings) {
      assert.equal(warning.meta.errorCode, 400)
      assert.equal(warning.meta.reason, 'telegram_html_parse_fallback')
      const serialized = JSON.stringify(warning)
      assert.notInclude(serialized, 'secret-body')
      assert.notInclude(serialized, 'secret-edit')
      assert.notInclude(serialized, 'secret-draft')
    }
  })

  test('K088: non-entity 400 error stays permanent with no fallback retry or warn', async ({
    assert,
  }) => {
    const calls: RecordedApiCall[] = []
    const warnings: unknown[] = []
    const bot = {
      api: {
        async sendMessage(chatId: unknown, text: unknown, other?: unknown) {
          calls.push({ method: 'sendMessage', args: [chatId, text, other] })
          throw grammyError(400, undefined, 'Bad Request: chat not found')
        },
      },
    } as unknown as Bot<Context>

    const sender = new TelegramSender(bot, {
      warn(meta, message) {
        warnings.push({ meta, message })
      },
    })

    let caught: unknown
    try {
      await sender.sendText('777', '**hi**')
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, PermanentChannelError)
    assert.equal((caught as PermanentChannelError).code, 400)
    assert.lengthOf(calls, 1)
    assert.lengthOf(warnings, 0)
  })
})
