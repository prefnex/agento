import { connect, createServer, type AddressInfo } from 'node:net'
import { test } from '@japa/runner'
import { PRESET_ENDPOINTS, resolveAiProviderHost } from '#contracts/ai_gateway'
import {
  assertSafeProviderUrl,
  normalizeCustomProviderBaseUrl,
  pinnedLookup,
  UnsafeProviderUrlError,
} from '#integrations/http/guarded_fetch'
import { createAiSdkCaller } from '#integrations/ai/sdk_caller'

test.group('K081 AI provider kinds & SSRF guard', () => {
  test('resolveAiProviderHost returns fixed hosts for native/presets and null for custom', ({
    assert,
  }) => {
    assert.equal(resolveAiProviderHost({ sdkProvider: 'openai' }), 'api.openai.com')
    assert.equal(resolveAiProviderHost({ sdkProvider: 'anthropic' }), 'api.anthropic.com')
    assert.equal(
      resolveAiProviderHost({ sdkProvider: 'google' }),
      'generativelanguage.googleapis.com'
    )
    assert.equal(
      resolveAiProviderHost({ sdkProvider: 'openai_compatible', preset: 'pollinations' }),
      'gen.pollinations.ai'
    )
    assert.equal(
      resolveAiProviderHost({ sdkProvider: 'openai_compatible', preset: 'opencode' }),
      'opencode.ai'
    )
    // K081-Q1: custom providers have no fixed host, so BYOK keys never resolve for them.
    assert.isNull(
      resolveAiProviderHost({
        sdkProvider: 'openai_compatible',
        preset: null,
        baseUrl: 'https://my-llm.example.com/v1',
      })
    )
  })

  test('normalizeCustomProviderBaseUrl normalizes HTTPS URL and strips trailing slash', ({
    assert,
  }) => {
    assert.equal(
      normalizeCustomProviderBaseUrl('https://llm.example.com/v1/'),
      'https://llm.example.com/v1'
    )
    assert.equal(
      normalizeCustomProviderBaseUrl('  https://llm.example.com/v1?foo=bar#baz  '),
      'https://llm.example.com/v1'
    )
  })

  test('SSRF guard rejects http://, credentials, and private/loopback/reserved addresses', async ({
    assert,
  }) => {
    await assert.rejects(
      () => assertSafeProviderUrl('http://llm.example.com/v1'),
      UnsafeProviderUrlError
    )
    await assert.rejects(
      () => assertSafeProviderUrl('https://user:pass@llm.example.com/v1'),
      UnsafeProviderUrlError
    )
    await assert.rejects(
      () =>
        assertSafeProviderUrl('https://internal.example.com/v1', {
          lookupFn: async () => ['127.0.0.1'],
        }),
      UnsafeProviderUrlError
    )
    await assert.rejects(
      () =>
        assertSafeProviderUrl('https://private.example.com/v1', {
          lookupFn: async () => ['10.0.0.5'],
        }),
      UnsafeProviderUrlError
    )
    await assert.rejects(
      () =>
        assertSafeProviderUrl('https://metadata.example.com/v1', {
          lookupFn: async () => ['169.254.169.254'],
        }),
      UnsafeProviderUrlError
    )
    await assert.rejects(
      () =>
        assertSafeProviderUrl('https://mixed.example.com/v1', {
          lookupFn: async () => ['93.184.216.34', '192.168.1.1'],
        }),
      UnsafeProviderUrlError
    )

    const ok = await assertSafeProviderUrl('https://public.example.com/v1', {
      lookupFn: async () => ['93.184.216.34'],
    })
    assert.equal(ok.pinnedAddress, '93.184.216.34')
  })

  test('a socket connects to the pinned address whether Node asks for one address or all', async ({
    assert,
    cleanup,
  }) => {
    const server = createServer((socket) => socket.end())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanup(() => void server.close())
    const { port } = server.address() as AddressInfo

    for (const autoSelectFamily of [true, false]) {
      const address = await new Promise((resolve, reject) => {
        const socket = connect({
          host: 'provider.test',
          port,
          autoSelectFamily,
          lookup: pinnedLookup('127.0.0.1'),
        })
        socket.on('connect', () => {
          resolve(socket.remoteAddress)
          socket.destroy()
        })
        socket.on('error', reject)
      })
      assert.equal(address, '127.0.0.1')
    }
  })

  test('google listModelIds paginates, filters supportedGenerationMethods, and strips models/', async ({
    assert,
  }) => {
    const requestedUrls: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      if (!url.includes('pageToken=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/ignored-aqa', supportedGenerationMethods: ['generateAnswer'] },
            ],
            nextPageToken: 'page-2',
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          ],
        }),
        { status: 200 }
      )
    }

    const caller = createAiSdkCaller({ sdkProvider: 'google' }, 'fake-google-key', fakeFetch)
    const ids = await caller.listModelIds()
    assert.deepEqual(ids, ['gemini-2.5-flash', 'text-embedding-004'])
    assert.equal(requestedUrls.length, 2)
    assert.include(requestedUrls[0], 'generativelanguage.googleapis.com/v1beta/models')
    assert.include(requestedUrls[1], 'pageToken=page-2')
  })

  test('opencode and pollinations presets list models from their fixed modelsUrl', async ({
    assert,
  }) => {
    const requestedUrls: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      requestedUrls.push(typeof input === 'string' ? input : input.toString())
      return new Response(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }), {
        status: 200,
      })
    }

    const opencodeCaller = createAiSdkCaller(
      { sdkProvider: 'openai_compatible', preset: 'opencode' },
      'fake-key',
      fakeFetch
    )
    const pollinationsCaller = createAiSdkCaller(
      { sdkProvider: 'openai_compatible', preset: 'pollinations' },
      'fake-key',
      fakeFetch
    )

    assert.deepEqual(await opencodeCaller.listModelIds(), ['model-a', 'model-b'])
    assert.deepEqual(await pollinationsCaller.listModelIds(), ['model-a', 'model-b'])
    assert.equal(requestedUrls[0], PRESET_ENDPOINTS.opencode.modelsUrl)
    assert.equal(requestedUrls[1], PRESET_ENDPOINTS.pollinations.modelsUrl)
  })

  test('OpenCode Go is told which conversation a call belongs to, and no one else is', async ({
    assert,
  }) => {
    const sent: Array<{ url: string; session: string | null; agent: string | null }> = []
    const fakeFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      sent.push({
        url: input.toString(),
        session: headers.get('x-opencode-session'),
        agent: headers.get('user-agent'),
      })
      return Response.json({
        choices: [
          { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
        ],
      })
    }
    const ask = (preset: string, sessionId?: string) =>
      createAiSdkCaller(
        { sdkProvider: 'openai_compatible', preset },
        'key',
        fakeFetch
      ).generateText({
        modelKey: 'm',
        messages: [{ role: 'user', content: 'hi' }],
        sessionId,
      })

    await ask('opencode_go', 'conversation-1')
    await ask('opencode_go')
    await ask('opencode', 'conversation-1')

    assert.equal(sent[0].url, 'https://opencode.ai/inference/go/openai/v1/chat/completions')
    assert.equal(sent[0].session, 'conversation-1')
    assert.match(sent[0].agent ?? '', /^Agento\//)
    assert.isNotEmpty(sent[1].session)
    assert.isNull(sent[2].session)
  })
})
