import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { DateTime } from 'luxon'
import { WebSocket } from 'ws'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import server from '@adonisjs/core/services/server'
import testUtils from '@adonisjs/core/services/test_utils'
import env from '#start/env'
import { isVoiceOrigin } from '#config/api'
import AiGateway, {
  encryptAiProviderKey,
  type AiCallOutcome,
  type AiSpeakInput,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type RealtimeVoiceInput,
  type RealtimeVoiceSession,
} from '#contracts/ai_gateway'
import { ApiStateStore } from '#contracts/api_state_store'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import UsageGate from '#contracts/extensions/usage_gate'
import InMemoryApiStateStore from '#integrations/queue/in_memory_api_state_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import VoiceSocketServer, { VOICE_SOCKET_PATH } from '#integrations/voice/voice_socket_server'
import { LoadToolsTool } from '#agent/tools/load_tools'
import AssistantToolRegistry from '#agent/tools/registry'
import type { AssistantTool } from '#contracts/assistant_tool'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import Approval from '#models/approval'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import ApprovalService from '#services/approvals/approval_service'
import AssistantRunService from '#services/conversations/assistant_run_service'
import vine from '@vinejs/vine'
import { assistantTurnJob, WEB_BURST_DEBOUNCE_MS } from '#jobs/conversations/assistant_turn_job'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import Message from '#models/message'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import UserRecipientService from '#services/account/user_recipient_service'
import ConversationService from '#services/conversations/conversation_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import WebChatService from '#services/conversations/web_chat_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import WelcomeService from '#services/personalization/welcome_service'
import PersonalizationService from '#services/personalization/personalization_service'
import VoiceSettingsService from '#services/settings/voice_settings_service'
import SpokenToolsService from '#services/conversations/spoken_tools_service'
import { PCM_BYTES_PER_SECOND } from '#services/voice/pcm'
import RealtimeVoiceService from '#services/voice/realtime_voice_service'
import VoiceConversationService, {
  type VoiceTimes,
} from '#services/voice/voice_conversation_service'
import { api, apiSignIn } from '#tests/helpers/api'
import { waitUntil } from '#tests/helpers/live'

const OUTCOME: AiCallOutcome = {
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: 0,
  modelId: 'fake',
  providerId: 'fake',
  providerCostUsd: 0,
  viaByok: false,
  fallbackUsed: false,
}

class VoiceGateway extends AiGateway {
  heard: string[] = []
  read: string[] = []
  spoken: AiSpeakInput[] = []
  prompts: string[] = []
  realtime: RealtimeVoiceInput | null = null
  toolAnswers: unknown[] = []
  private over: (dropped: boolean) => void = () => {}

  constructor(private reply = 'عندك ميعاد الساعة خمسة.') {
    super()
  }
  async transcribe() {
    return { ...OUTCOME, text: this.heard.shift() ?? '' }
  }
  async speak(input: AiSpeakInput) {
    const { text } = input
    this.spoken.push(input)
    this.read.push(text)
    return { ...OUTCOME, audio: Buffer.from(`mp3:${text}`), mimeType: 'audio/mpeg' }
  }
  async openRealtimeVoice(input: RealtimeVoiceInput): Promise<RealtimeVoiceSession> {
    this.realtime = input
    const ended = new Promise<boolean>((resolve) => {
      this.over = resolve
    })
    return {
      writesUserText: true,
      sendAudio: () => {},
      answerTool: (_id, _name, output) => this.toolAnswers.push(output),
      stopAnswer: () => {},
      close: async () => this.over(false),
      outcome: ended.then((dropped) => ({ ...OUTCOME, seconds: 1, dropped })),
    }
  }
  drop() {
    this.over(true)
  }
  async streamText({ messages }: AiStreamTextInput): Promise<AiStreamTextResult> {
    this.prompts.push(JSON.stringify(messages))
    const { reply } = this
    async function* textStream() {
      yield reply
    }
    return {
      textStream: textStream(),
      usage: Promise.resolve(OUTCOME),
      toolCalls: Promise.resolve([]),
    }
  }
  async generateText(): Promise<never> {
    throw new Error('not used')
  }
  async embed(): Promise<never> {
    throw new Error('not used')
  }
  async listProviderModelIds() {
    return []
  }
}

class SwitchGate extends UsageGate {
  allowed = true
  async check() {
    return this.allowed
      ? { allowed: true as const }
      : { allowed: false as const, reasonCode: 'voice_minutes' }
  }
}

const SPEECH = Buffer.alloc(PCM_BYTES_PER_SECOND / 2)
for (let at = 0; at < SPEECH.length; at += 2) {
  SPEECH.writeInt16LE(Math.round(Math.sin(at / 20) * 8000), at)
}
const SILENCE = Buffer.alloc(PCM_BYTES_PER_SECOND)

test.group('Voice conversation (K126, T308)', (group) => {
  let queued: string[] = []
  group.tap((t) => t.timeout(20_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    const queue = await app.container.make('queue')
    const original = queue.enqueue.bind(queue)
    queued = []
    queue.enqueue = (async (name: string) => {
      queued.push(name)
      return { id: 'recorded-job' }
    }) as unknown as typeof queue.enqueue
    app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
    const states = new InMemoryApiStateStore()
    app.container.swap(ApiStateStore, () => states)
    return () => {
      queue.enqueue = original
      for (const token of [
        ConversationLockStore,
        ApiStateStore,
        AiGateway,
        UsageGate,
        VoiceConversationService,
      ]) {
        app.container.restore(token as typeof AiGateway)
      }
    }
  })

  async function setup(capabilities: string[], times: Partial<VoiceTimes> = {}) {
    const user = await User.create({
      fullName: 'Voice Tester',
      email: `voice-${randomUUID()}@test.local`,
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
      locale: 'ar',
    })
    const provider = await AiProvider.create({
      name: 'P',
      sdkProvider: 'openai',
      apiKeyEncrypted: encryptAiProviderKey('k'),
      enabled: true,
    })
    for (const capability of capabilities) {
      await AiModel.create({
        providerId: provider.id,
        modelKey: capability,
        capabilities: [capability],
        priceTier: '1',
        priority: 0,
        costInputPerMtok: '0',
        costOutputPerMtok: '0',
        embeddingDims: 1024,
        enabled: true,
      })
    }
    const gateway = new VoiceGateway()
    const gate = new SwitchGate()
    app.container.swap(AiGateway, () => gateway)
    app.container.swap(UsageGate, () => gate)
    const service = new VoiceConversationService(
      await app.container.make(RealtimeVoiceService),
      await app.container.make(WebChatService),
      await app.container.make(ApiStateStore),
      await app.container.make(DeviceService),
      await app.container.make(UserRecipientService),
      await app.container.make(PersonalizationService),
      await app.container.make(PromptAssembler),
      await app.container.make(AssistantDocumentService),
      await app.container.make(VoiceSettingsService),
      await app.container.make(SpokenToolsService)
    )
    service.setTimesForTesting({ pollMs: 20, ...times })
    app.container.swap(VoiceConversationService, () => service)

    const conversations = await app.container.make(ConversationService)
    const main = await conversations.getOrProvisionMain(user.id)
    const http = server.getNodeServer()!
    const sockets = new VoiceSocketServer({
      allowsOrigin: isVoiceOrigin,
      connect: (ticket, link) => service.connect(ticket, link),
    })
    const others = http.listeners('upgrade')
    sockets.attach(http)

    const said = async () => {
      const rows = await Message.query().where('conversationId', main.id).orderBy('id')
      return rows.map(({ role, inputType, content }) => [role, inputType, content])
    }
    /** What the worker does with the turn the conversation queued. */
    const runTurn = async () => {
      let trigger: Message | null = null
      await waitUntil(async () => {
        if (!queued.includes('assistant.turn')) return false
        trigger = await Message.query().where('userId', user.id).orderBy('id', 'desc').first()
        return true
      })
      // The typing pause of the site.
      await new Promise((resolve) => setTimeout(resolve, WEB_BURST_DEBOUNCE_MS + 50))
      await assistantTurnJob.handle(
        { userId: user.id, conversationId: main.id, triggerMessageId: trigger!.id },
        { version: 1 }
      )
    }
    return {
      user,
      main,
      gateway,
      gate,
      service,
      said,
      runTurn,
      async stop() {
        await service.endAll()
        sockets.close()
        for (const listener of http.listeners('upgrade')) {
          if (!others.includes(listener)) http.off('upgrade', listener as () => void)
        }
      },
    }
  }

  /** The client: what it received, and its connection. */
  async function call(ticket: string, origin = new URL(env.get('APP_URL')).origin) {
    const { port } = server.getNodeServer()!.address() as AddressInfo
    const socket = new WebSocket(`ws://127.0.0.1:${port}${VOICE_SOCKET_PATH}`, { origin })
    const events: any[] = []
    const sounds: Buffer[] = []
    socket.on('message', (data: Buffer, isBinary) =>
      isBinary ? sounds.push(data) : events.push(JSON.parse(data.toString()))
    )
    await new Promise((resolve, reject) => {
      socket.once('open', resolve)
      socket.once('error', reject)
    })
    socket.send(JSON.stringify({ type: 'start', ticket }))
    const got = (type: string) => events.filter((event) => event.type === type)
    return { socket, events, sounds, got }
  }

  for (const caller of ['site', 'app'] as const) {
    test(`without a realtime model the ${caller} is heard, answered by the assistant and read to`, async ({
      assert,
      client,
      cleanup,
    }) => {
      const voice = await setup(['transcribe', 'speech'])
      cleanup(voice.stop)
      voice.gateway.heard = ['عندي إيه بكرة؟']
      const personalization = await app.container.make(PersonalizationService)
      await personalization.updateProfile(
        { userId: voice.user.id, via: 'dashboard' },
        { voice: 'ash' }
      )

      let ticket: string
      if (caller === 'app') {
        const { token } = await apiSignIn(voice.user)
        const page = await api(client, 'get', `/api/v1/conversations/${voice.main.id}/messages`, {
          token,
        })
        assert.isTrue(page.body().data.voiceAvailable)
        const path = `/api/v1/conversations/${voice.main.id}/voice`
        const response = await api(client, 'post', path, { token })
        ticket = response.body().data.ticket
      } else {
        const devices = await app.container.make(DeviceService)
        const deviceId = await devices.registerSignIn(voice.user.id, { userAgent: null, ip: null })
        const response = await client
          .post(`/chats/${voice.main.id}/voice`)
          .withSession({ auth_web: voice.user.id, deviceId })
          .withCsrfToken()
        response.assertStatus(200)
        ticket = response.body().ticket
      }

      const { socket, sounds, got } = await call(
        ticket,
        caller === 'app' ? 'tauri://localhost' : undefined
      )
      await waitUntil(() => got('ready').length === 1)
      for (const sound of [SPEECH, SILENCE]) {
        for (let at = 0; at < sound.length; at += 4800) socket.send(sound.subarray(at, at + 4800))
      }
      await voice.runTurn()
      await waitUntil(() => got('answer-done').length === 1)

      assert.deepEqual(got('clip'), [{ type: 'clip', mimeType: 'audio/mpeg' }])
      assert.deepEqual(
        got('working').map(({ on }) => on),
        [true, false]
      )
      assert.equal(sounds[0].toString(), 'mp3:عندك ميعاد الساعة خمسة.')
      assert.include(voice.gateway.prompts[0], 'المستخدم يكلمك بصوته الآن')
      // In the voice they chose, and the way a person talks (K135).
      assert.equal(voice.gateway.spoken[0].voice, 'ash')
      assert.include(voice.gateway.spoken[0].directions ?? '', 'مصري قاهري')
      socket.send(JSON.stringify({ type: 'end' }))
      await waitUntil(() => got('ended').length === 1)
      assert.equal(got('ended')[0].reason, 'user')
      // Each side once, and only as text (ACC-35, ACC-40).
      assert.deepEqual(await voice.said(), [
        ['user', 'voice', 'عندي إيه بكرة؟'],
        ['assistant', 'text', 'عندك ميعاد الساعة خمسة.'],
      ])
    })
  }

  test('with a realtime model small talk is kept, and work goes through the assistant once', async ({
    assert,
    cleanup,
  }) => {
    const voice = await setup(['realtime'])
    cleanup(voice.stop)
    const actor = { userId: voice.user.id, via: 'app' as const }
    const webChat = await app.container.make(WebChatService)
    await webChat.storeSpoken(actor, voice.main.id, 'assistant', 'نتكلم عن رحلة أسوان')
    // The screens are in English, and the chat is not (K135).
    await voice.user.merge({ locale: 'en' }).save()
    const documents = await app.container.make(AssistantDocumentService)
    await documents.save(actor, 'soul', { content: 'بيحب النيل.' })
    const welcome = await app.container.make(WelcomeService)
    await welcome.start(actor, voice.main.id)
    const { ticket } = await voice.service.createTicket(actor, voice.main.id, null)
    const { sounds, got } = await call(ticket)
    await waitUntil(() => got('ready').length === 1)
    const { onEvent, tools, instructions } = voice.gateway.realtime!
    // It knows what was being talked about before the call.
    assert.include(instructions, 'نتكلم عن رحلة أسوان')
    assert.include(instructions, 'بيحب النيل.')
    assert.include(instructions, 'مصري قاهري')
    // They chose to get to know each other by voice (ACC-47).
    assert.include(instructions, 'محادثة تعارف')
    // The only tool: nothing sensitive is in the voice model's hands (ACC-34).
    assert.deepEqual(
      tools?.map(({ name }) => name),
      ['ask_assistant']
    )

    onEvent({ type: 'user-speaking' })
    onEvent({ type: 'user-silent' })
    onEvent({ type: 'audio', audio: Buffer.from('pcm!') })
    onEvent({ type: 'assistant-text', text: 'أهلا بيك' })
    // The user's words come late, and still stand first.
    onEvent({ type: 'user-text', id: 'a', text: 'إزيك' })
    onEvent({ type: 'answer-done' })

    onEvent({ type: 'user-silent' })
    onEvent({ type: 'user-text', id: 'b', text: 'عندي إيه بكرة؟' })
    onEvent({ type: 'assistant-text', text: 'لحظة أشوف' })
    onEvent({
      type: 'tool-call',
      call: { id: '1', name: 'ask_assistant', args: { request: 'مواعيد بكرة' } },
    })
    onEvent({ type: 'answer-done' })
    await voice.runTurn()
    await waitUntil(() => voice.gateway.toolAnswers.length === 1)
    assert.deepEqual(voice.gateway.toolAnswers, [{ reply: 'عندك ميعاد الساعة خمسة.' }])
    onEvent({ type: 'assistant-text', text: 'عندك ميعاد خمسة' })
    onEvent({ type: 'answer-done' })
    onEvent({ type: 'assistant-text', text: 'حاجة تانية؟' })
    onEvent({ type: 'answer-done' })

    voice.gateway.drop()
    await waitUntil(() => got('ended').length === 1)
    assert.equal(got('ended')[0].reason, 'failed')
    assert.equal(sounds[0].toString(), 'pcm!')
    await voice.service.endAll()
    assert.deepEqual(await voice.said(), [
      ['assistant', 'text', 'نتكلم عن رحلة أسوان'],
      ['user', 'voice', 'إزيك'],
      ['assistant', 'text', 'أهلا بيك'],
      ['user', 'voice', 'عندي إيه بكرة؟'],
      ['assistant', 'text', 'عندك ميعاد الساعة خمسة.'],
      ['assistant', 'text', 'حاجة تانية؟'],
    ])
  })

  test('when the admin chose so the voice model works itself, and what is sensitive waits for the button (K129)', async ({
    assert,
    cleanup,
  }) => {
    const ran: string[] = []
    const tool = (name: string, sensitive: boolean): AssistantTool => ({
      name,
      category: 'calendar',
      description: name,
      summary: name,
      sensitive,
      execution: 'inline',
      parametersSchema: { type: 'object', properties: { day: { type: 'string' } } },
      parametersValidator: vine.create({ day: vine.string() }),
      async execute(_ctx, { day }) {
        ran.push(`${name}:${day}`)
        return { done: `${name}:${day}` }
      },
    })
    const registry = new AssistantToolRegistry()
    for (const one of [new LoadToolsTool(), tool('see_day', false), tool('clear_day', true)]) {
      registry.register(one)
    }
    app.container.swap(AssistantToolRegistry, () => registry)
    app.container.swap(PinnedToolsStore, () => new InMemoryPinnedToolsStore())
    cleanup(() => {
      app.container.restore(AssistantToolRegistry)
      app.container.restore(PinnedToolsStore)
    })
    const voice = await setup(['realtime'])
    cleanup(voice.stop)
    const actor = { userId: voice.user.id, via: 'app' as const }
    const settings = await app.container.make(VoiceSettingsService)
    await settings.chooseWorker(actor, 'direct')

    const { ticket } = await voice.service.createTicket(actor, voice.main.id, null)
    const { got } = await call(ticket)
    await waitUntil(() => got('ready').length === 1)
    const { onEvent, tools } = voice.gateway.realtime!
    assert.deepEqual(
      tools?.map(({ name }) => name),
      ['load_tools', 'use_tool', 'recall_memories']
    )
    // What is remembered stays out of a temporary chat (PRV-03).
    const conversations = await app.container.make(ConversationService)
    const temporary = await conversations.createTemporaryConversation(actor)
    const spokenTools = await app.container.make(SpokenToolsService)
    const apart = await spokenTools.open(actor, temporary.id, { locale: 'ar', timezone: 'UTC' })
    assert.notInclude(JSON.stringify(apart.tools), 'recall_memories')

    let calls = 0
    const use = async (name: string, args: Record<string, unknown>) => {
      onEvent({ type: 'tool-call', call: { id: `c${++calls}`, name, args } })
      await waitUntil(() => voice.gateway.toolAnswers.length === calls)
      return JSON.stringify(voice.gateway.toolAnswers.at(-1))
    }
    const says = (id: string, text: string) => {
      onEvent({ type: 'user-silent' })
      onEvent({ type: 'user-text', id, text })
    }

    says('a', 'عندي إيه بكرة؟')
    onEvent({ type: 'assistant-text', text: 'لحظة أشوف' })
    assert.include(await use('load_tools', { categories: ['calendar'] }), '"parameters"')
    onEvent({ type: 'answer-done' })
    const day = '{"day":"fri"}'
    assert.include(await use('use_tool', { name: 'see_day', arguments: day }), 'see_day:fri')
    assert.include(await use('use_tool', { name: 'made_up', arguments: day }), 'unknown_tool')
    onEvent({ type: 'assistant-text', text: 'يومك فاضي' })
    onEvent({ type: 'answer-done' })

    says('b', 'امسح اليوم كله، موافق')
    const clear = { name: 'clear_day', arguments: day }
    assert.include(await use('use_tool', clear), 'waiting_for_approval')
    // A second one can't push the first away, and reading goes on beside it.
    assert.include(await use('use_tool', clear), 'another_approval_is_waiting')
    assert.include(await use('use_tool', { name: 'see_day', arguments: day }), 'see_day:fri')
    onEvent({ type: 'assistant-text', text: 'اضغط الزر' })
    onEvent({ type: 'answer-done' })
    assert.deepEqual(ran, ['see_day:fri', 'see_day:fri'])
    assert.notInclude(queued, 'assistant.turn')

    // The button works after the conversation has ended, and once.
    await voice.service.endAll()
    const task = await Task.query().where('userId', voice.user.id).firstOrFail()
    assert.equal(task.status, 'waiting_approval')
    const approval = await Approval.query().where('userId', voice.user.id).firstOrFail()
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: voice.user.id, via: 'dashboard' }, approval.id, 'approve', {
      via: 'dashboard',
    })
    const runs = await app.container.make(AssistantRunService)
    const resume = { taskId: task.id, approvalId: approval.id }
    assert.equal(await runs.resumeParkedTurn(resume), 'completed')

    const steps = await TaskStep.query().where('taskId', task.id).where('kind', 'tool')
    assert.sameMembers(
      steps.map(({ toolName }) => toolName),
      ['load_tools', 'see_day', 'see_day', 'clear_day']
    )
    const words = await Message.query().where('conversationId', voice.main.id).whereNull('card')
    assert.sameDeepMembers(
      words.map(({ role, content }) => [role, content]),
      [
        ['user', 'عندي إيه بكرة؟'],
        ['assistant', 'يومك فاضي'],
        ['user', 'امسح اليوم كله، موافق'],
        ['assistant', 'اضغط الزر'],
        ['assistant', 'عندك ميعاد الساعة خمسة.'],
      ]
    )
    await runs.resumeParkedTurn(resume)
    assert.deepEqual(ran, ['see_day:fri', 'see_day:fri', 'clear_day:fri'])
  })

  test('a ticket opens one conversation once, for its owner, from a known page', async ({
    assert,
    client,
    cleanup,
  }) => {
    const voice = await setup(['realtime'])
    cleanup(voice.stop)
    const { token } = await apiSignIn(voice.user)
    const path = `/api/v1/conversations/${voice.main.id}/voice`
    const ask = () => api(client, 'post', path, { token })

    const stranger = await User.create({
      fullName: 'S',
      email: `s-${randomUUID()}@test.local`,
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })
    const other = await apiSignIn(stranger)
    const foreign = await api(client, 'post', path, { token: other.token })
    foreign.assertStatus(404)

    const given = await ask()
    const { ticket } = given.body().data
    await assert.rejects(() => call(ticket, 'https://evil.test'), /403/)
    const first = await call(ticket)
    await waitUntil(() => first.got('ready').length === 1)

    for (const bad of [ticket, 'made-up']) {
      const again = await call(bad)
      await waitUntil(() => again.got('ended').length === 1)
      assert.equal(again.got('ended')[0].reason, 'refused')
    }
    const second = await ask()
    second.assertStatus(403)
    assert.equal(second.body().errors[0].reason, 'already_open')

    // Leaving is ending, so the next one opens.
    first.socket.terminate()
    await waitUntil(async () => {
      const next = await ask()
      return next.status() === 200
    })

    voice.gate.allowed = false
    const refused = await ask()
    assert.equal(refused.body().errors[0].reason, 'voice_minutes')
    await AiModel.query().delete()
    const none = await ask()
    assert.equal(none.body().errors[0].reason, 'not_set_up')
  })

  test('it closes when nobody speaks, and counts the assistant working as not quiet', async ({
    assert,
    cleanup,
  }) => {
    const voice = await setup(['realtime'], { idleMs: 200, replyMs: 600 })
    cleanup(voice.stop)
    const actor = { userId: voice.user.id, via: 'app' as const }
    const { ticket } = await voice.service.createTicket(actor, voice.main.id, null)
    const { got } = await call(ticket)
    await waitUntil(() => got('ready').length === 1)

    // Nobody runs the turn, so the voice says that the answer comes later.
    const request = { request: 'ابحث لي' }
    voice.gateway.realtime!.onEvent({
      type: 'tool-call',
      call: { id: '1', name: 'ask_assistant', args: request },
    })
    await waitUntil(() => voice.gateway.toolAnswers.length === 1)
    assert.lengthOf(got('ended'), 0)
    assert.match(JSON.stringify(voice.gateway.toolAnswers[0]), /ما زلت أعمل/)
    await waitUntil(() => got('ended').length === 1)
    assert.equal(got('ended')[0].reason, 'idle')
  })
})
