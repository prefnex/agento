import { test } from '@japa/runner'
import {
  createAiSdkCaller,
  inferCapabilitiesFromMetadata,
  splitSystemMessages,
  toSdkMessages,
  toSdkTools,
  toToolCalls,
} from '#integrations/ai/sdk_caller'

test.group('AI SDK caller message split (K037 R1)', () => {
  test('system + user mix: system goes to instructions, rest pass through', ({ assert }) => {
    const split = splitSystemMessages([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
    ])

    assert.equal(split.instructions, 'Be brief.')
    assert.deepEqual(split.messages, [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
    ])
  })

  test('multiple system messages join with a blank line in order', ({ assert }) => {
    const split = splitSystemMessages([
      { role: 'system', content: 'First rule.' },
      { role: 'user', content: 'Question' },
      { role: 'system', content: 'Second rule.' },
    ])

    assert.equal(split.instructions, 'First rule.\n\nSecond rule.')
    assert.deepEqual(split.messages, [{ role: 'user', content: 'Question' }])
  })

  test('system-only prompt yields instructions and no messages', ({ assert }) => {
    const split = splitSystemMessages([{ role: 'system', content: 'Only this.' }])

    assert.equal(split.instructions, 'Only this.')
    assert.deepEqual(split.messages, [])
  })

  test('no-system prompt passes through untouched', ({ assert }) => {
    const input = [
      { role: 'user' as const, content: 'Hello' },
      { role: 'assistant' as const, content: 'Hi' },
    ]
    const split = splitSystemMessages(input)

    assert.isUndefined(split.instructions)
    assert.deepEqual(split.messages, input)
  })
})

test.group('AI SDK caller tool conversions (K039-R8)', () => {
  test('toSdkTools: absent or empty definitions yield undefined (plain chat)', ({ assert }) => {
    assert.isUndefined(toSdkTools(undefined))
    assert.isUndefined(toSdkTools([]))
  })

  test('toSdkTools: definitions become schema-only SDK tools keyed by name', ({ assert }) => {
    const schema = {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    }
    const tools = toSdkTools([
      { name: 'echo_tool', description: 'Echoes text', parametersSchema: schema },
    ])

    assert.isDefined(tools)
    assert.deepEqual(Object.keys(tools ?? {}), ['echo_tool'])
    const echo = (
      tools as Record<string, { description?: string; inputSchema?: { jsonSchema?: unknown } }>
    )['echo_tool']
    assert.equal(echo.description, 'Echoes text')
    assert.deepEqual(echo.inputSchema?.jsonSchema, schema)
    // Schema-only: the SDK must never execute our tools (AG-03).
    assert.notProperty(echo as object, 'execute')
  })

  test('toSdkMessages: string content passes through, parts map to SDK shapes', ({ assert }) => {
    const messages = toSdkMessages([
      { role: 'user', content: 'ping' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'checking' },
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'echo_tool',
            input: { text: 'ping' },
          },
        ],
      },
    ])

    assert.deepEqual(messages[0], { role: 'user', content: 'ping' })
    assert.deepEqual(messages[1], {
      role: 'assistant',
      content: [
        { type: 'text', text: 'checking' },
        { type: 'tool-call', toolCallId: 'call-1', toolName: 'echo_tool', input: { text: 'ping' } },
      ],
    })
  })

  test('toSdkMessages: tool-result parts become JSON tool output', ({ assert }) => {
    const messages = toSdkMessages([
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call-1',
            toolName: 'echo_tool',
            output: { echoed: 'ping' },
          },
        ],
      },
    ])

    assert.deepEqual(messages[0], {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-1',
          toolName: 'echo_tool',
          output: { type: 'json', value: { echoed: 'ping' } },
        },
      ],
    })
  })

  test('toToolCalls: maps provider calls to contract calls and wraps non-record inputs', ({
    assert,
  }) => {
    const calls = toToolCalls([
      { toolCallId: 'c1', toolName: 'echo_tool', input: { text: 'ping' } },
      { toolCallId: 'c2', toolName: 'odd_tool', input: 'raw-string' },
      { toolCallId: 'c3', toolName: 'list_tool', input: ['a', 'b'] },
    ])

    assert.deepEqual(calls, [
      { id: 'c1', name: 'echo_tool', args: { text: 'ping' } },
      { id: 'c2', name: 'odd_tool', args: { value: 'raw-string' } },
      { id: 'c3', name: 'list_tool', args: { value: ['a', 'b'] } },
    ])
  })
})

test.group('Model capability inference', () => {
  test('image generators are tagged image, not chat', ({ assert }) => {
    assert.deepEqual(inferCapabilitiesFromMetadata({ id: 'flux', category: 'image' }), ['image'])
    assert.deepEqual(
      inferCapabilitiesFromMetadata({
        id: 'some-model',
        supported_endpoints: ['/v1/images/generations'],
      }),
      ['image']
    )
    assert.notInclude(
      inferCapabilitiesFromMetadata({ id: 'stable-diffusion-xl', output_modalities: ['image'] }),
      'chat'
    )
  })

  test('a live voice model is never a chat model, and one that only writes is nothing (K125)', ({
    assert,
  }) => {
    const live = { category: 'realtime', supported_endpoints: ['/realtime', '/v1/realtime'] }
    assert.deepEqual(
      inferCapabilitiesFromMetadata({
        ...live,
        id: 'openai/gpt-realtime-2.1',
        output_modalities: ['text', 'audio'],
        capabilities: ['tool_calling'],
      }),
      ['realtime', 'tools']
    )
    assert.deepEqual(
      inferCapabilitiesFromMetadata({
        ...live,
        id: 'openai/gpt-live-transcribe',
        output_modalities: ['text'],
      }),
      []
    )
    assert.deepEqual(inferCapabilitiesFromMetadata({ id: 'gpt-realtime-mini' }), ['realtime'])
    assert.deepEqual(
      inferCapabilitiesFromMetadata({
        id: 'openai/tts-1',
        category: 'audio',
        output_modalities: ['audio'],
        supported_endpoints: ['/v1/audio/speech', '/v1/chat/completions'],
      }),
      ['speech']
    )
  })

  test('video and 3d categories are never chat', ({ assert }) => {
    assert.deepEqual(inferCapabilitiesFromMetadata({ id: 'veo', category: 'video' }), [])
    assert.deepEqual(inferCapabilitiesFromMetadata({ id: 'mesh', category: '3d' }), [])
  })

  test('tool calling and reasoning flags become tools and reasoning', ({ assert }) => {
    assert.sameMembers(
      inferCapabilitiesFromMetadata({
        id: 'openai-large',
        category: 'text',
        tools: true,
        reasoning: true,
      }),
      ['chat', 'tools', 'reasoning']
    )
    assert.sameMembers(
      inferCapabilitiesFromMetadata({
        id: 'other',
        category: 'text',
        capabilities: ['Tool_Calling', 'reasoning'],
      }),
      ['chat', 'tools', 'reasoning']
    )
  })

  test('K120: a provider that lists only names still says which models read images', ({
    assert,
  }) => {
    const readsImages = (id: string) => inferCapabilitiesFromMetadata({ id }).includes('vision')
    for (const id of [
      'claude-sonnet-5-6',
      'anthropic/claude-opus-5-6',
      'gpt-4o-mini',
      'gpt-6-luna',
      'google/gemini-3-pro',
      'qwen3-vl-plus',
    ]) {
      assert.isTrue(readsImages(id), id)
    }
    for (const id of [
      'claude-2.1',
      'gpt-3.5-turbo',
      'gpt-4o-mini-tts',
      'deepseek-chat',
      'gemini-embedding-001',
    ]) {
      assert.isFalse(readsImages(id), id)
    }
    assert.isFalse(
      inferCapabilitiesFromMetadata({
        id: 'gpt-6-luna',
        category: 'text',
        input_modalities: ['text'],
      }).includes('vision')
    )
  })

  test('each provider says what a model can do in its own way', ({ assert }) => {
    // DeepRelay: `modality`, and features among the request parameters.
    assert.sameMembers(
      inferCapabilitiesFromMetadata({
        id: 'deeprelay/deepseek-v4.1-flash',
        modality: 'chat',
        category: 'chat',
        supported_parameters: ['messages', 'tools', 'reasoning_effort', 'vision'],
      }),
      ['chat', 'vision', 'tools', 'reasoning']
    )
    assert.sameMembers(
      inferCapabilitiesFromMetadata({
        id: 'deeprelay/glm-5.3',
        category: 'chat',
        supported_parameters: ['messages', 'tools', 'reasoning_effort'],
      }),
      ['chat', 'tools', 'reasoning']
    )

    // OpenCode: `type`, `modalities` with MIME types, and a flag per feature.
    const openCode = (id: string, type: string, input: string[], output: string[], tools = false) =>
      inferCapabilitiesFromMetadata({
        id,
        type,
        modalities: { input, output },
        capabilities: { tools: { supported: tools }, reasoning: { supported: tools } },
      })
    assert.sameMembers(
      openCode('deepseek-v4.1-flash', 'chat', ['text', 'image/png'], ['text'], true),
      ['chat', 'vision', 'tools', 'reasoning']
    )
    // The name belongs to a family that sees, but the provider says this one doesn't.
    assert.sameMembers(openCode('gpt-5.3-codex-spark', 'chat', ['text'], ['text'], true), [
      'chat',
      'tools',
      'reasoning',
    ])
    assert.deepEqual(openCode('muse-image-2.0', 'image', ['text'], ['image/png']), ['image'])
    assert.deepEqual(openCode('voyage-4', 'embedding', ['text'], ['embedding']), ['embedding'])
    assert.deepEqual(openCode('sonic-3', 'speech', ['text'], ['audio/mpeg']), ['speech'])
    assert.deepEqual(openCode('veo-3.1', 'video', ['text', 'image/png'], ['video/mp4']), [])
    assert.deepEqual(openCode('jev-1.16', 'decision', ['text', 'image/png'], ['decision']), [])
    assert.deepEqual(
      openCode('voxtral-small-transcribe-3', 'transcription', ['audio/mpeg'], ['text']),
      ['transcribe']
    )

    // OpenRouter's shape, which many compatible gateways copy.
    assert.sameMembers(
      inferCapabilitiesFromMetadata({
        id: 'vendor/model',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        supported_parameters: ['tools', 'reasoning'],
      }),
      ['chat', 'vision', 'tools', 'reasoning']
    )

    // Names only: what the whole family does.
    assert.sameMembers(inferCapabilitiesFromMetadata({ id: 'claude-opus-5-6', type: 'model' }), [
      'chat',
      'vision',
      'tools',
      'reasoning',
    ])
  })

  test('a plain text model is still chat', ({ assert }) => {
    assert.deepEqual(inferCapabilitiesFromMetadata({ id: 'gpt-x', category: 'text' }), ['chat'])
  })
})

test.group('Reading aloud with a talking chat model (K135)', () => {
  test('it is listed as a voice, and reads the text as directed', async ({ assert }) => {
    const modelKey = 'openai/gpt-audio-1.5'
    assert.includeMembers(
      inferCapabilitiesFromMetadata({
        id: modelKey,
        category: 'text',
        supported_endpoints: ['/v1/chat/completions'],
      }),
      ['chat', 'speech']
    )

    let url = ''
    let sent: any
    const fetchFn = (async (to: string, init: RequestInit) => {
      url = to
      sent = JSON.parse(init.body as string)
      const data = Buffer.from('mp3').toString('base64')
      return Response.json({ choices: [{ message: { audio: { data } } }] })
    }) as unknown as typeof fetch
    const provider = { id: 'p', name: 'P', sdkProvider: 'openai', baseUrl: null, preset: null }
    const caller = createAiSdkCaller(provider, 'k', fetchFn)
    const spoken = await caller.speak!({
      modelKey,
      text: 'عندك ميعاد',
      voice: 'ash',
      directions: 'Slowly.',
    })

    assert.equal(url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(sent.audio.voice, 'ash')
    assert.include(sent.messages[0].content, 'Slowly.')
    assert.include(sent.messages[1].content, 'عندك ميعاد')
    assert.deepEqual(spoken, { audio: Buffer.from('mp3'), mimeType: 'audio/mpeg' })
  })
})
