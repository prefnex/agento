import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import type { Update } from 'grammy/types'
import { normalizeTelegramUpdate } from '#integrations/telegram/normalize_update'
import { TELEGRAM_ALLOWED_REACTIONS } from '#integrations/telegram/telegram_sender'
import {
  formatReactionMarker,
  formatReplyContext,
} from '#services/conversations/message_annotations'

test.group('K083/K084/K085 replies & reactions', () => {
  test('K083: normalizes reply_to_message text and quote.text', ({ assert }) => {
    const update = {
      update_id: 1,
      message: {
        message_id: 20,
        date: 1_700_000_000,
        chat: { id: 99, type: 'private', first_name: 'Omar' },
        from: { id: 99, is_bot: false, first_name: 'Omar' },
        text: 'ازاي',
        reply_to_message: {
          message_id: 19,
          date: 1_699_999_900,
          chat: { id: 99, type: 'private', first_name: 'Omar' },
          from: { id: 99, is_bot: false, first_name: 'Omar' },
          text: 'ازاي اغير اسم البوت في تيليجرام',
        },
      },
    } as unknown as Update

    const normalized = normalizeTelegramUpdate(update)
    assert.isNotNull(normalized)
    assert.equal(normalized!.kind, 'text')
    assert.equal(normalized!.text, 'ازاي')
    assert.deepEqual(normalized!.replyTo, {
      externalMessageId: '19',
      quote: 'ازاي اغير اسم البوت في تيليجرام',
    })
  })

  test('K083: prefers Bot API quote.text when user quotes a substring', ({ assert }) => {
    const update = {
      update_id: 2,
      message: {
        message_id: 21,
        date: 1_700_000_001,
        chat: { id: 99, type: 'private', first_name: 'Omar' },
        from: { id: 99, is_bot: false, first_name: 'Omar' },
        text: 'explain this part',
        quote: { text: 'important snippet', position: 10 },
        reply_to_message: {
          message_id: 19,
          date: 1_699_999_900,
          chat: { id: 99, type: 'private', first_name: 'Omar' },
          from: { id: 99, is_bot: false, first_name: 'Omar' },
          text: 'A much longer original message containing an important snippet here.',
        },
      },
    } as unknown as Update

    const normalized = normalizeTelegramUpdate(update)
    assert.deepEqual(normalized?.replyTo, {
      externalMessageId: '19',
      quote: 'important snippet',
    })
  })

  test('K083: formats the screenshot reply case for the assistant prompt', ({ assert }) => {
    const promptText = formatReplyContext({
      role: 'user',
      time: DateTime.fromISO('2026-12-21T16:10:00Z').toUTC(),
      text: 'ممكن نربط تيليجرام بدون دومين؟',
      userMessage: 'ازاي',
    })
    assert.include(promptText, 'In reply to (user, 16:10): ممكن نربط تيليجرام بدون دومين؟')
    assert.include(promptText, 'ازاي')
  })

  test('K084: normalizes message_reaction with emoji and custom_emoji, ignoring paid', ({
    assert,
  }) => {
    const update = {
      update_id: 300,
      message_reaction: {
        chat: { id: 99, type: 'private', first_name: 'Omar' },
        message_id: 42,
        user: { id: 99, is_bot: false, first_name: 'Omar' },
        date: 1_700_000_005,
        old_reaction: [],
        new_reaction: [
          { type: 'emoji', emoji: '👍' },
          { type: 'custom_emoji', custom_emoji_id: '5368324170671202286' },
          { type: 'paid' },
        ],
      },
    } as unknown as Update

    const normalized = normalizeTelegramUpdate(update)
    assert.isNotNull(normalized)
    assert.equal(normalized!.kind, 'reaction')
    assert.equal(normalized!.externalMessageId, '42')
    assert.equal(normalized!.updateId, '300')
    assert.deepEqual(normalized!.reactions, [
      { emoji: '👍' },
      { customEmojiId: '5368324170671202286' },
    ])
  })

  test('K084: formats reaction marker compactly by actor', ({ assert }) => {
    const marker = formatReactionMarker([
      { actor: 'user', emoji: '👍', fallback: '👍' },
      { actor: 'user', emoji: null, fallback: '✨' },
      { actor: 'assistant', emoji: '❤️', fallback: '❤️' },
    ])
    assert.equal(marker, '[user reacted: 👍 ✨] [assistant reacted: ❤️]')
  })

  test('K085: Telegram allowed reactions includes common emojis and excludes unsupported ones', ({
    assert,
  }) => {
    assert.isTrue(TELEGRAM_ALLOWED_REACTIONS.includes('👍'))
    assert.isTrue(TELEGRAM_ALLOWED_REACTIONS.includes('❤️'))
    assert.isFalse(TELEGRAM_ALLOWED_REACTIONS.includes('🦄🦄🦄'))
  })
})
