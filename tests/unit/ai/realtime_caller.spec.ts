import { test } from '@japa/runner'
import { createOpenAI } from '@ai-sdk/openai'
import { type WebSocket, WebSocketServer } from 'ws'
import type { RealtimeVoiceEvent } from '#contracts/ai_gateway'
import { openRealtimeSession } from '#integrations/ai/realtime_caller'

type Wire = { type: string; [key: string]: unknown }

/** A provider that speaks OpenAI's realtime protocol, on this machine. */
async function startProvider() {
  const server = new WebSocketServer({ port: 0 })
  await new Promise((resolve) => server.once('listening', resolve))
  const { port } = server.address() as { port: number }
  const received: Wire[] = []
  const requests: Array<{ url?: string; authorization?: string }> = []
  const { promise: client, resolve } = Promise.withResolvers<WebSocket>()
  server.on('connection', (socket, request) => {
    requests.push({ url: request.url, authorization: request.headers.authorization })
    socket.on('message', (data) => received.push(JSON.parse(String(data))))
    resolve(socket)
  })
  return { server, received, requests, client, baseURL: `http://127.0.0.1:${port}/v1` }
}

async function until(check: () => boolean) {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 100) throw new Error('It did not happen in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test.group('Realtime voice connection (K125)', () => {
  test('talks to the provider and gives back our own events', async ({ assert, cleanup }) => {
    const provider = await startProvider()
    cleanup(() => provider.server.close())
    const events: RealtimeVoiceEvent[] = []
    const session = await openRealtimeSession({
      model: createOpenAI({ apiKey: 'k', baseURL: provider.baseURL }).experimental_realtime('m-1'),
      instructions: 'Speak Arabic',
      voice: 'cedar',
      tools: [{ name: 'ask', description: 'Ask', parametersSchema: { type: 'object' } }],
      writesUserText: false,
      onEvent: (event) => events.push(event),
    })
    const socket = await provider.client
    const say = (event: Wire) => socket.send(JSON.stringify(event))
    const sent = (type: string) => provider.received.filter((event) => event.type === type)

    await until(() => sent('session.update').length === 1)
    assert.deepEqual(provider.requests, [
      { url: '/v1/realtime?model=m-1', authorization: 'Bearer k' },
    ])
    const setup = JSON.stringify(provider.received[0])
    assert.include(setup, '"voice":"cedar"')
    assert.notInclude(setup, 'transcription')

    const ids = { response_id: 'r1', item_id: 'i1' }
    say({ type: 'input_audio_buffer.speech_started', item_id: 'u1' })
    say({ type: 'response.created', response: { id: 'r1' } })
    const delta = Buffer.from([1, 2]).toString('base64')
    say({ type: 'response.output_audio.delta', ...ids, delta })
    say({ type: 'response.output_audio_transcript.done', ...ids, transcript: 'أهلا' })
    say({
      type: 'response.function_call_arguments.done',
      ...ids,
      call_id: 'c1',
      name: 'ask',
      arguments: '{"request":"x"}',
    })
    await until(() => events.some((event) => event.type === 'tool-call'))

    // The result is sent now, and the answer to it only once the model is silent.
    session.answerTool('c1', 'ask', { ok: true })
    await until(() => sent('conversation.item.create').length === 1)
    assert.lengthOf(sent('response.create'), 0)
    const usage = { input_tokens: 100, output_tokens: 40, total_tokens: 140 }
    say({ type: 'response.done', response: { id: 'r1', status: 'completed', usage } })
    await until(() => sent('response.create').length === 1)

    assert.deepEqual(events, [
      { type: 'user-speaking' },
      { type: 'audio', audio: Buffer.from([1, 2]) },
      { type: 'assistant-text', text: 'أهلا' },
      { type: 'tool-call', call: { id: 'c1', name: 'ask', args: { request: 'x' } } },
      { type: 'answer-done' },
    ])

    await session.close()
    const ended = await session.ended
    assert.isFalse(ended.dropped)
    assert.deepEqual(ended.usage, { inputTokens: 100, outputTokens: 40, cachedTokens: 0 })
  })

  test('says when the provider dropped the session', async ({ assert, cleanup }) => {
    const provider = await startProvider()
    cleanup(() => provider.server.close())
    const session = await openRealtimeSession({
      model: createOpenAI({ apiKey: 'k', baseURL: provider.baseURL }).experimental_realtime('m-1'),
      instructions: '',
      writesUserText: true,
      onEvent: () => {},
    })
    const socket = await provider.client
    socket.terminate()
    const ended = await session.ended
    assert.isTrue(ended.dropped)
  })
})
