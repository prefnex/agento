import { test } from '@japa/runner'
import type { gmail_v1 } from 'googleapis'
import GoogleGmailClient, {
  buildRaw,
  encodeSubject,
} from '#integrations/connectors/gmail/google_gmail_client'
import { GmailHeaderInjectionError } from '#contracts/gmail_client'

/**
 * K063-R3/R5/R6: the real SDK client exercised against a stubbed
 * googleapis surface (injected factory, no network): response
 * shaping, nested MIME walk with bounds, HTML fallback + charset,
 * request shapes, header-injection refusal, subject folding.
 */

interface CapturedCall {
  method: string
  params: Record<string, unknown>
}

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64')
}

function part(partial: Record<string, unknown>): gmail_v1.Schema$MessagePart {
  return partial as gmail_v1.Schema$MessagePart
}

function makeClient(overrides: { listResponse?: unknown; getResponse?: unknown }): {
  client: GoogleGmailClient
  calls: CapturedCall[]
} {
  const calls: CapturedCall[] = []
  const record = (method: string, data: unknown) => async (params: Record<string, unknown>) => {
    calls.push({ method, params })
    return { data }
  }
  const fake = {
    users: {
      messages: {
        list: record('messages.list', overrides.listResponse ?? { messages: [{ id: 'm1' }] }),
        get: record('messages.get', overrides.getResponse),
        modify: record('messages.modify', { id: 'm1' }),
        send: record('messages.send', { id: 'sent-1', threadId: 'th-1' }),
        trash: record('messages.trash', { id: 'm1' }),
      },
      drafts: {
        create: record('drafts.create', { id: 'd1', message: { id: 'dm1' } }),
      },
    },
  }
  const client = new GoogleGmailClient(() => fake as never)
  return { client, calls }
}

const AUTH = { accessToken: 'token-1' }

test.group('GoogleGmailClient (K063)', () => {
  test('list shaping: metadata fetch per id maps headers to summary', async ({ assert }) => {
    const { client, calls } = makeClient({
      getResponse: {
        id: 'm1',
        threadId: 't1',
        snippet: 'snip',
        labelIds: ['INBOX'],
        payload: {
          mimeType: 'message/rfc822',
          headers: [
            { name: 'Subject', value: 'Hello' },
            { name: 'From', value: 'Bob <bob@example.com>' },
            { name: 'To', value: 'me@example.com' },
            { name: 'Date', value: 'Fri, 19 Dec 2026 10:00:00 +0200' },
          ],
        },
      },
    })
    const summaries = await client.listMessages({ auth: AUTH, query: 'is:unread', maxResults: 5 })
    assert.lengthOf(summaries, 1)
    assert.equal(summaries[0].subject, 'Hello')
    assert.equal(summaries[0].from, 'Bob <bob@example.com>')
    assert.deepEqual(summaries[0].labelIds, ['INBOX'])
    const getCall = calls.find((c) => c.method === 'messages.get')
    assert.equal(getCall?.params.format, 'metadata')
    assert.deepEqual(getCall?.params.metadataHeaders, ['Subject', 'From', 'To', 'Date'])
    const listCall = calls.find((c) => c.method === 'messages.list')
    assert.equal(listCall?.params.q, 'is:unread')
    assert.equal(listCall?.params.userId, 'me')
  })

  test('get: nested MIME walk finds text/plain and lists attachments', async ({ assert }) => {
    const { client } = makeClient({
      getResponse: {
        id: 'm1',
        payload: {
          mimeType: 'multipart/mixed',
          headers: [{ name: 'Subject', value: 'Nested' }],
          parts: [
            part({
              mimeType: 'multipart/alternative',
              parts: [
                part({ mimeType: 'text/plain', body: { data: b64('Plain hello') } }),
                part({ mimeType: 'text/html', body: { data: b64('<p>HTML hello</p>') } }),
              ],
            }),
            part({
              mimeType: 'application/pdf',
              filename: 'report.pdf',
              body: { size: 4321, data: b64('binary') },
            }),
          ],
        },
      },
    })
    const message = await client.getMessage({ auth: AUTH, id: 'm1' })
    assert.include(message.bodyText ?? '', 'Plain hello')
    assert.deepEqual(message.attachments, [
      { filename: 'report.pdf', mimeType: 'application/pdf', size: 4321 },
    ])
  })

  test('R6: body excerpt capped at 3000 chars during the walk', async ({ assert }) => {
    const { client } = makeClient({
      getResponse: {
        id: 'm1',
        payload: {
          mimeType: 'text/plain',
          body: { data: b64('x'.repeat(5000)) },
        },
      },
    })
    const message = await client.getMessage({ auth: AUTH, id: 'm1' })
    assert.lengthOf(message.bodyText ?? '', 3000)
  })

  test('R6: walk stops past depth 10 (deeply nested text is not collected)', async ({ assert }) => {
    let deepest: Record<string, unknown> = {
      mimeType: 'text/plain',
      body: { data: b64('too deep') },
    }
    for (let depth = 0; depth < 12; depth++) {
      deepest = { mimeType: 'multipart/mixed', parts: [deepest] }
    }
    const { client } = makeClient({ getResponse: { id: 'm1', payload: deepest } })
    const message = await client.getMessage({ auth: AUTH, id: 'm1' })
    assert.isNull(message.bodyText)
  })

  test('R5: HTML-only mail extracts bounded text (tags stripped, entities decoded)', async ({
    assert,
  }) => {
    const { client } = makeClient({
      getResponse: {
        id: 'm1',
        payload: {
          mimeType: 'text/html',
          body: {
            data: b64(
              '<html><style>.x{color:red}</style><p>Hi &amp; bye &lt;now&gt; &#8212; café</p><script>alert(1)</script></html>'
            ),
          },
        },
      },
    })
    const message = await client.getMessage({ auth: AUTH, id: 'm1' })
    assert.equal(message.bodyText, 'Hi & bye <now> — café')
  })

  test('R5: declared charset is honored (iso-8859-1)', async ({ assert }) => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]) // café in latin1
    const { client } = makeClient({
      getResponse: {
        id: 'm1',
        payload: {
          mimeType: 'text/plain',
          headers: [{ name: 'Content-Type', value: 'text/plain; charset=iso-8859-1' }],
          body: { data: latin1.toString('base64') },
        },
      },
    })
    const message = await client.getMessage({ auth: AUTH, id: 'm1' })
    assert.equal(message.bodyText, 'café')
  })

  test('R3: modify/trash/draft/send request shapes', async ({ assert }) => {
    const { client, calls } = makeClient({})
    await client.modifyMessage({
      auth: AUTH,
      id: 'm1',
      addLabelIds: ['STAR'],
      removeLabelIds: ['INBOX'],
    })
    const modify = calls.find((c) => c.method === 'messages.modify')
    assert.equal(modify?.params.userId, 'me')
    assert.deepEqual(modify?.params.requestBody, {
      addLabelIds: ['STAR'],
      removeLabelIds: ['INBOX'],
    })

    await client.trashMessage({ auth: AUTH, id: 'm1' })
    const trash = calls.find((c) => c.method === 'messages.trash')
    assert.equal(trash?.params.id, 'm1')

    const draft = await client.createDraft({
      auth: AUTH,
      to: 'bob@example.com',
      subject: 'Draft subject',
      body: 'Draft body',
    })
    assert.equal(draft.draftId, 'd1')
    const draftCall = calls.find((c) => c.method === 'drafts.create')
    const rawParam = (draftCall?.params.requestBody as { message: { raw: string } }).message.raw
    const decoded = Buffer.from(rawParam.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'utf8'
    )
    assert.include(decoded, 'To: bob@example.com')
    assert.include(decoded, 'Subject: Draft subject')
    assert.include(decoded, 'Draft body')

    const sent = await client.sendMessage({
      auth: AUTH,
      message: { to: 'bob@example.com', subject: 'S', body: 'B', threadId: 'th-9' },
    })
    assert.equal(sent.id, 'sent-1')
    const sendCall = calls.find((c) => c.method === 'messages.send')
    assert.equal((sendCall?.params.requestBody as { threadId?: string }).threadId, 'th-9')
  })

  test('R1/R9b: buildRaw refuses CRLF in to/subject; unicode subjects fold to ≤75-char encoded-words', async ({
    assert,
  }) => {
    assert.throws(
      () => buildRaw({ to: 'a@b.com\r\nBcc: victim@x', subject: 'Hi', body: 'x' }),
      GmailHeaderInjectionError
    )
    assert.throws(
      () => buildRaw({ to: 'a@b.com', subject: 'Hi\r\nBcc: victim@x', body: 'x' }),
      GmailHeaderInjectionError
    )

    const longUnicode = 'Réunion importante — ordre du jour très chargé avec beaucoup de détails'
    const encoded = encodeSubject(longUnicode)
    const words = encoded.split('\r\n ')
    assert.isTrue(words.length > 1, 'long unicode subject folds')
    for (const word of words) {
      assert.isTrue(word.length <= 75, `encoded-word ${word} exceeds 75 chars`)
      assert.match(word, /^=\?UTF-8\?B\?[A-Za-z0-9+/]+={0,2}\?=$/)
    }
    const decoded = words
      .map((word) => Buffer.from(word.slice(10, -2), 'base64').toString('utf8'))
      .join('')
    assert.equal(decoded, longUnicode)
    assert.equal(encodeSubject('plain ascii'), 'plain ascii')
  })
})
