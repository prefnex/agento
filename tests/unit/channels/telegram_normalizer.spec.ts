import { test } from '@japa/runner'
import type { Update } from 'grammy/types'
import { normalizeTelegramUpdate } from '#integrations/telegram/normalize_update'
import TelegramIngestService from '#services/channels/telegram_ingest_service'
import InvalidWebhookSecretException from '#exceptions/channels/invalid_webhook_secret_exception'
import app from '@adonisjs/core/services/app'

/**
 * Fixture helper: builds a plain-object update and views it as grammY's
 * `Update` type — the normalizer only reads the fields it maps, and every
 * spec below asserts exactly those reads.
 */
function asUpdate(fixture: unknown): Update {
  return fixture as Update
}

const baseMessage = {
  message_id: 501,
  from: { id: 424242, is_bot: false, first_name: 'Omar', last_name: 'Test' },
  chat: { id: 424242, type: 'private' },
  date: 1797638000,
}

test.group('Telegram update normalizer', () => {
  test('text message → unified text shape', ({ assert }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({ update_id: 1, message: { ...baseMessage, text: 'hello assistant' } })
    )

    assert.deepEqual(normalized, {
      channel: 'telegram',
      externalUserId: '424242',
      externalChatId: '424242',
      externalMessageId: '501',
      senderDisplayName: 'Omar Test',
      kind: 'text',
      text: 'hello assistant',
    })
  })

  test('voice message → unified voice shape with a file reference and no text', ({ assert }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({
        update_id: 2,
        message: {
          ...baseMessage,
          voice: {
            file_id: 'voice-file-id',
            file_unique_id: 'voice-unique-id',
            mime_type: 'audio/ogg',
            file_size: 12345,
            duration: 3,
          },
        },
      })
    )

    assert.equal(normalized?.kind, 'voice')
    assert.deepEqual(normalized?.fileRef, {
      fileId: 'voice-file-id',
      fileUniqueId: 'voice-unique-id',
      mimeType: 'audio/ogg',
      fileSize: 12345,
    })
    assert.isUndefined(normalized?.text)
  })

  test('document message → unified file shape with caption and file names', ({ assert }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({
        update_id: 3,
        message: {
          ...baseMessage,
          caption: 'the rental contract',
          document: {
            file_id: 'doc-file-id',
            file_unique_id: 'doc-unique-id',
            file_name: 'contract.pdf',
            mime_type: 'application/pdf',
            file_size: 999,
          },
        },
      })
    )

    assert.equal(normalized?.kind, 'file')
    assert.equal(normalized?.caption, 'the rental contract')
    assert.equal(normalized?.fileRef?.fileName, 'contract.pdf')
    assert.equal(normalized?.fileRef?.mimeType, 'application/pdf')
  })

  test('photo message → unified file shape referencing the largest size', ({ assert }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({
        update_id: 4,
        message: {
          ...baseMessage,
          caption: 'look at this',
          photo: [
            { file_id: 'small-id', file_unique_id: 'small-unique', width: 90, height: 90 },
            { file_id: 'large-id', file_unique_id: 'large-unique', width: 800, height: 800 },
          ],
        },
      })
    )

    assert.equal(normalized?.kind, 'file')
    assert.equal(normalized?.caption, 'look at this')
    assert.equal(normalized?.fileRef?.fileId, 'large-id')
    assert.equal(normalized?.fileRef?.fileUniqueId, 'large-unique')
  })

  test('callback_query → unified callback shape with the originating message id', ({ assert }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({
        update_id: 5,
        callback_query: {
          id: 'callback-1',
          from: { id: 424242, is_bot: false, first_name: 'Omar' },
          chat_instance: 'instance-1',
          data: 'approval:approve:42',
          message: {
            message_id: 777,
            from: { id: 999, is_bot: true, first_name: 'Agento' },
            chat: { id: 424242, type: 'private' },
            date: 1797638100,
            text: 'Approve?',
          },
        },
      })
    )

    assert.equal(normalized?.kind, 'callback')
    assert.equal(normalized?.callbackData, 'approval:approve:42')
    assert.equal(normalized?.callbackId, 'callback-1')
    assert.equal(normalized?.externalMessageId, '777')
    assert.equal(normalized?.externalChatId, '424242')
    assert.equal(normalized?.externalUserId, '424242')
    assert.equal(normalized?.senderDisplayName, 'Omar')
  })

  test('inline callback_query without a message → null originating id, callback still normalized', ({
    assert,
  }) => {
    const normalized = normalizeTelegramUpdate(
      asUpdate({
        update_id: 6,
        callback_query: {
          id: 'callback-2',
          from: { id: 424242, is_bot: false, first_name: 'Omar' },
          chat_instance: 'instance-1',
          inline_message_id: 'inline-1',
          data: 'approval:reject:42',
        },
      })
    )

    assert.equal(normalized?.kind, 'callback')
    assert.isNull(normalized?.externalMessageId)
    assert.equal(normalized?.externalChatId, '')
  })

  test('unsupported updates normalize to null and are dropped', ({ assert }) => {
    // Sticker message: none of text/voice/document/photo.
    assert.isNull(
      normalizeTelegramUpdate(
        asUpdate({
          update_id: 7,
          message: { ...baseMessage, sticker: { file_id: 's1', file_unique_id: 'u1' } },
        })
      )
    )
    // Edited messages are not ingested as new turns.
    assert.isNull(
      normalizeTelegramUpdate(
        asUpdate({ update_id: 8, edited_message: { ...baseMessage, text: 'edited' } })
      )
    )
  })
})

test.group('Telegram webhook secret verification', () => {
  test('a wrong secret token is rejected before any adapter work', async ({ assert }) => {
    const ingest = await app.container.make(TelegramIngestService)

    await assert.rejects(
      () => ingest.handleWebhook({ update_id: 1 }, 'not-the-secret'),
      InvalidWebhookSecretException
    )
  })

  test('a missing secret token header is rejected', async ({ assert }) => {
    const ingest = await app.container.make(TelegramIngestService)

    await assert.rejects(
      () => ingest.handleWebhook({ update_id: 1 }, undefined),
      InvalidWebhookSecretException
    )
  })
})
