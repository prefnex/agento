import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import type StepCheck from '#agent/screen_control/step_check'
import ScreenControlLoop from '#agent/screen_control/screen_control_loop'
import AssistantToolRegistry from '#agent/tools/registry'
import { ControlComputerTool, StopScreenControlTool } from '#agent/tools/screen_control_tools'
import AiGateway, {
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextResult,
  type AiToolCall,
} from '#contracts/ai_gateway'
import { ChannelSender } from '#contracts/channel_sender'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { DeviceCommandTransport } from '#contracts/device_command_transport'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import type { DeviceCommand } from '#contracts/screen_control'
import { createQueueRedisConnection } from '#integrations/queue/bullmq_queue'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import InMemoryDeviceCommandTransport from '#integrations/queue/in_memory_device_command_transport'
import InMemoryDevicePresenceStore from '#integrations/queue/in_memory_device_presence_store'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import RedisDeviceCommandTransport from '#integrations/queue/redis_device_command_transport'
import queueConfig from '#config/queue'
import ActivityLog from '#models/activity_log'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import Approval from '#models/approval'
import ChannelIdentity from '#models/channel_identity'
import InstanceSetting from '#models/instance_setting'
import Message from '#models/message'
import ScreenControlSession from '#models/screen_control_session'
import TaskStep from '#models/task_step'
import User from '#models/user'
import UserDevice from '#models/user_device'
import DeviceService from '#services/account/device_service'
import ApprovalService from '#services/approvals/approval_service'
import AssistantRunService from '#services/conversations/assistant_run_service'
import ConversationService from '#services/conversations/conversation_service'
import { openWork } from '#services/conversations/message_work_seal'
import ScreenControlAvailabilityService from '#services/screen_control/screen_control_availability_service'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'
import { api, apiSignIn } from '#tests/helpers/api'

const ROUTE = '/api/v1/screen-control'
const TYPED = 'typed-marker-123'
const PICTURE = `/9j/${Buffer.from('screen-marker '.repeat(20)).toString('base64').replaceAll('=', '')}`
const USAGE = { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }
const SERVED = {
  modelId: 'fake-model',
  providerId: 'fake-provider',
  providerCostUsd: 0,
  viaByok: false,
  fallbackUsed: false,
}

interface Reply {
  text?: string
  calls?: [name: string, args: Record<string, unknown>][]
}

/** Chat legs stream; session legs are generated. Each takes the next reply of its own script. */
class ScriptedGateway extends AiGateway {
  chat: Reply[] = []
  session: Reply[] = []
  /** The independent check (K115). Without a script, every step is a normal one. */
  checks: (Record<string, unknown> | Error | 'never')[] = []
  /** The look before "done" is believed. Without a script, it shows it. */
  outcomes: Record<string, unknown>[] = []
  seen: { kind: 'chat' | 'session' | 'check' | 'outcome'; input: AiGenerateTextInput }[] = []

  private next(kind: 'chat' | 'session', input: AiGenerateTextInput) {
    this.seen.push({
      kind,
      input: structuredClone({ ...input, abortSignal: undefined, onThinking: undefined }),
    })
    const { text = '', calls = [] } = this[kind].shift() ?? { text: 'ok' }
    return {
      text,
      toolCalls: calls.map(([name, args]): AiToolCall => ({ id: randomUUID(), name, args })),
    }
  }

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    if (input.tools?.[0].name === 'verdict') {
      this.seen.push({ kind: 'check', input: structuredClone({ ...input, onThinking: undefined }) })
      const answer = this.checks.shift() ?? {
        verdict: 'normal',
        target: 'a list',
        sameTarget: true,
      }
      if (answer === 'never') return new Promise(() => {})
      if (answer instanceof Error) throw answer
      const toolCalls = [{ id: randomUUID(), name: 'verdict', args: answer }]
      return { text: '', toolCalls, ...USAGE, ...SERVED }
    }
    if (input.tools?.[0].name === 'outcome') {
      this.seen.push({
        kind: 'outcome',
        input: structuredClone({ ...input, onThinking: undefined }),
      })
      const args = this.outcomes.shift() ?? { front: 'It', verdict: 'shown', missing: '' }
      return {
        text: '',
        toolCalls: [{ id: randomUUID(), name: 'outcome', args }],
        ...USAGE,
        ...SERVED,
      }
    }
    return { ...this.next('session', input), ...USAGE, ...SERVED }
  }

  async streamText(input: AiGenerateTextInput): Promise<AiStreamTextResult> {
    const { text, toolCalls } = this.next('chat', input)
    async function* stream() {
      if (text) yield text
    }
    return {
      textStream: stream(),
      usage: Promise.resolve({ ...USAGE, ...SERVED }),
      toolCalls: Promise.resolve(toolCalls),
    }
  }

  async embed(): Promise<never> {
    throw new Error('embed unused')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

class SilentSender extends ChannelSender {
  async sendText() {
    return { externalMessageId: '1' }
  }
  async editText() {}
  async sendTyping() {}
  async deleteMessage() {}
}

type Cleanup = (callback: () => void | Promise<void>) => void

async function setup(cleanup: Cleanup) {
  const gateway = new ScriptedGateway()
  const commands = new InMemoryDeviceCommandTransport()
  const presence = new InMemoryDevicePresenceStore()
  const registry = new AssistantToolRegistry()
  const sessions = () => app.container.make(ScreenControlSessionService)
  registry.register(new ControlComputerTool(sessions))
  registry.register(new StopScreenControlTool(sessions))

  const swaps = [
    [AiGateway, gateway],
    [DeviceCommandTransport, commands],
    [DevicePresenceStore, presence],
    [AssistantToolRegistry, registry],
    [ChannelSender, new SilentSender()],
    [OutboundStateStore, new InMemoryOutboundStateStore()],
    [ConversationLockStore, new InMemoryConversationLockStore()],
    [PinnedToolsStore, new InMemoryPinnedToolsStore()],
  ] as const
  for (const [token, value] of swaps) {
    app.container.swap(token as any, () => value as any)
    cleanup(() => app.container.restore(token as any))
  }

  const queue = await app.container.make('queue')
  const jobs: { name: string; payload: any }[] = []
  const { enqueue } = queue
  queue.enqueue = (async (name: string, payload: unknown) => {
    jobs.push({ name, payload })
    return { id: 'noop-job' }
  }) as never
  cleanup(() => {
    queue.enqueue = enqueue
  })

  const provider = await AiProvider.create({
    name: 'Session Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: Buffer.from('stored-key'),
    enabled: true,
  })
  await AiModel.create({
    providerId: provider.id,
    modelKey: 'session-vision',
    capabilities: ['chat', 'vision'],
    priceTier: '1',
    priority: 1,
    enabled: true,
  })

  const user = await User.create({
    fullName: 'Session Tester',
    email: `session-${randomUUID()}@test.local`,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    locale: 'en',
  })
  const signInDevice = async (label: string) => {
    const signedIn = await apiSignIn(user)
    await UserDevice.query().where('id', signedIn.deviceId).update({
      deviceLabel: label,
      screenControlEnabledAt: new Date(),
      screenControlSupport: 'ready',
    })
    await presence.markOnline(signedIn.deviceId, 'stream', 60_000)
    return signedIn
  }

  const identity = await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId: `ext-${randomUUID()}`,
    displayName: null,
    notificationsEnabled: false,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  const conversations = await app.container.make(ConversationService)
  const { id: conversationId } = await db.transaction((trx) =>
    conversations.getOrCreateChannelConversation(user.id, identity.id, trx)
  )
  const say = async (content: string, deviceId?: string) => {
    await conversations.appendMessage(
      { userId: user.id, via: 'channel' },
      { conversationId, role: 'user', inputType: 'text', content, channel: 'telegram' }
    )
    const service = await app.container.make(AssistantRunService)
    return service.runTurn({ userId: user.id, conversationId, deviceId, identity })
  }
  const start = async (deviceId: string) => {
    const service = await sessions()
    const session = await service.start(
      { userId: user.id, via: 'channel' },
      { deviceId, goal: 'Open the notes', conversationId }
    )
    return session!
  }
  const loop = await app.container.make(ScreenControlLoop)
  loop.setTimingForTesting({ resultTimeoutMs: 1500, pausedCheckMs: 5 })

  return {
    gateway,
    commands,
    presence,
    jobs,
    user,
    identityId: identity.id,
    signInDevice,
    conversationId,
    say,
    start,
    loop,
  }
}

/** The app on a device: it answers the commands it can take, over the API, until stopped. */
function playDevice(
  cleanup: Cleanup,
  client: ApiClient,
  token: string,
  commands: InMemoryDeviceCommandTransport,
  onCommand: (command: DeviceCommand) => Promise<object | void> | object | void = () => {}
) {
  let playing = true
  const taken: DeviceCommand[] = []
  const done = (async () => {
    for (let next = 0; playing;) {
      if (next >= commands.sent.length) {
        await new Promise((resolve) => setTimeout(resolve, 5))
        continue
      }
      const { id } = commands.sent[next++].command
      const response = await api(client, 'post', `${ROUTE}/commands/${id}/take`, { token })
      if (response.status() !== 200) continue
      const command = response.body().data
      taken.push(command)
      const image = { screen: 1, width: 800, height: 600, mimeType: 'image/jpeg', data: PICTURE }
      const json = (await onCommand(command)) ?? { status: 'done', screens: 1, image }
      if ('drop' in json) continue
      await api(client, 'post', `${ROUTE}/commands/${id}/result`, { token, json })
    }
  })()
  const stop = async () => {
    playing = false
    await done
  }
  cleanup(stop)
  return { taken, stop }
}

async function waitFor(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 5000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${condition}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const reload = (session: ScreenControlSession) => ScreenControlSession.findOrFail(session.id)

async function stateOf(session: ScreenControlSession) {
  const { status, endReason } = await reload(session)
  return endReason ?? status
}

test.group('Screen control sessions (K114, P026)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1, AC2: a Telegram request asks which device, waits for approval, runs there and answers there', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { gateway, commands, user } = run
    const laptop = await run.signInDevice('Laptop')
    const desktop = await run.signInDevice('Desktop')

    // Two devices: the model is told to ask, and may only name one of them.
    gateway.chat = [{ text: 'Laptop or Desktop?' }]
    await run.say('Open my notes on the computer')
    const [offered] = gateway.seen
    const tool = offered.input.tools!.find(({ name }) => name === 'control_computer')!
    assert.sameMembers((tool.parametersSchema.properties as any).device.enum, ['Laptop', 'Desktop'])
    assert.include(String(offered.input.messages[0].content), 'More than one device is available')

    // From the app, only the device that asked is on offer (SCN-04).
    gateway.chat = [{ text: 'ok' }]
    await run.say('Open my notes here', laptop.deviceId)
    const own = gateway.seen.at(-1)!.input.tools!.find(({ name }) => name === 'control_computer')!
    assert.deepEqual((own.parametersSchema.properties as any).device.enum, ['Laptop'])

    gateway.chat = [
      { calls: [['control_computer', { goal: 'Open the notes', device: 'Desktop' }]] },
      { text: 'It started.' },
    ]
    assert.equal(await run.say('On the desktop'), 'parked')
    assert.lengthOf(await ScreenControlSession.all(), 0)
    assert.lengthOf(commands.sent, 0)

    const approval = await Approval.query().where('user_id', user.id).firstOrFail()
    assert.equal(approval.targetAccount, 'Desktop')
    const asked = run.jobs.findLast(({ payload }) => payload.approvalId === approval.id)
    assert.include(asked!.payload.text, 'Open the notes')
    assert.include(asked!.payload.text, 'Desktop')

    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'channel' }, approval.id, 'approve', {
      via: 'channel',
    })
    const service = await app.container.make(AssistantRunService)
    assert.equal(
      await service.resumeParkedTurn({ taskId: approval.taskId!, approvalId: approval.id }),
      'completed'
    )
    const session = await ScreenControlSession.firstOrFail()
    assert.equal(session.deviceId, desktop.deviceId)

    const device = playDevice(cleanup, client, desktop.token, commands)
    gateway.session = [
      { calls: [['click', { x: 900, y: 10 }]] },
      { calls: [['click', { x: 10.4, y: 20 }]] },
      { calls: [['done', { success: true, summary: 'The notes are open.' }]] },
    ]
    const job = run.jobs.find(({ name }) => name === 'screen_control.session')!
    await run.loop.run(job.payload.sessionId)
    await device.stop()

    // The first click was outside the picture, so it never left the server.
    assert.deepEqual(
      device.taken.map(({ action }) => action),
      [
        { type: 'screenshot' },
        { type: 'zoom', x: 0, y: 0, width: 22, height: 40 },
        { type: 'click', x: 10, y: 20, button: 'left', count: 1 },
        { type: 'screenshot' },
      ]
    )
    assert.equal(await stateOf(session), 'completed')
    const answer = 'Done on Desktop: The notes are open.'
    const last = await Message.query()
      .where('conversation_id', run.conversationId)
      .orderBy('created_at', 'desc')
      .firstOrFail()
    assert.deepEqual([last.role, last.content], ['assistant', answer])
    assert.equal(run.jobs.at(-1)!.payload.text, answer)

    const logged = await ActivityLog.query()
      .where('user_id', user.id)
      .whereLike('action', 'screen_control.%')
      .orderBy('id')
    assert.deepEqual(
      logged.map(({ action }) => action),
      ['screen_control.started', 'screen_control.ended']
    )
    assert.deepInclude(logged[1].params, {
      device: 'Desktop',
      reason: 'completed',
      steps: 'screenshot 2, zoom 1, click 1',
    })
  })

  test('AC3: the chat stays free while a session runs, and "stop" ends it', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    const second = await run.start(deviceId)
    assert.isNull(second)

    const device = playDevice(cleanup, client, token, run.commands, ({ action }) =>
      action.type === 'wait' ? { drop: true } : undefined
    )
    run.gateway.session = [{ calls: [['wait', { seconds: 5 }]] }]
    const running = run.loop.run(session.id)
    await waitFor(() => device.taken.length === 2)

    run.gateway.chat = [{ text: 'Four.' }]
    assert.equal(await run.say('What is two and two?'), 'completed')
    assert.equal(await stateOf(session), 'running')

    run.gateway.chat = [{ calls: [['stop_screen_control', {}]] }, { text: 'Stopped.' }]
    assert.equal(await run.say('stop'), 'completed')
    await running
    await device.stop()
    const ended = await reload(session)
    assert.deepEqual([ended.status, ended.endReason], ['ended', 'stopped'])
    assert.lengthOf(run.commands.sent, 2)
  })

  test('AC4: a session ends at its limits, on sign-out, on disable and on disconnect', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const service = await app.container.make(ScreenControlSessionService)
    const cases: [string, (device: { token: string; deviceId: string }) => Promise<unknown>][] = [
      [
        'time_limit',
        ({ deviceId }) =>
          ScreenControlSession.query()
            .where('device_id', deviceId)
            .update({ expiresAt: new Date() }),
      ],
      ['device_unavailable', ({ token }) => api(client, 'post', '/api/v1/auth/logout', { token })],
      [
        'device_unavailable',
        ({ token }) =>
          api(client, 'put', '/api/v1/settings/security/screen-control', {
            token,
            json: { enabled: false, support: 'ready' },
          }),
      ],
      ['device_offline', ({ deviceId }) => run.presence.markOffline(deviceId, 'stream')],
      [
        'stopped',
        async ({ token, deviceId }) => {
          const { body } = await api(client, 'get', `${ROUTE}/session`, { token }).then(
            (response) => ({ body: response.body().data.session })
          )
          assert.deepInclude(body, { status: 'running', goal: 'Open the notes' })
          // Another device of the same user can't stop it.
          const other = await run.signInDevice('Other')
          const refused = await api(client, 'post', `${ROUTE}/sessions/${body.id}/stop`, {
            token: other.token,
          })
          refused.assertStatus(404)
          assert.isNotNull(await service.forDevice(run.user.id, deviceId))
          return api(client, 'post', `${ROUTE}/sessions/${body.id}/stop`, { token })
        },
      ],
    ]
    for (const [reason, happen] of cases) {
      const device = await run.signInDevice('Laptop')
      const session = await run.start(device.deviceId)
      assert.isNotNull(await service.current(session.id))
      await happen(device)
      assert.isNull(await service.current(session.id), reason)
      assert.equal(await stateOf(session), reason)
    }

    // Steps, with a limit the admin changed; and a session whose job is gone.
    await InstanceSetting.create({
      key: 'screen_control_limits',
      value: { maxMinutes: 1, maxSteps: 2 },
    })
    const { token, deviceId } = await run.signInDevice('Laptop')
    const limited = await run.start(deviceId)
    assert.equal(limited.expiresAt.diff(limited.startedAt).as('minutes'), 1)
    const device = playDevice(cleanup, client, token, run.commands)
    run.gateway.session = [{ calls: [['move', { x: 1, y: 1 }]] }]
    await run.loop.run(limited.id)
    await device.stop()
    assert.equal(await stateOf(limited), 'step_limit')

    const abandoned = await run.start(deviceId)
    await ScreenControlSession.query().where('id', abandoned.id).update({ expiresAt: new Date() })
    await service.sweep()
    assert.equal(await stateOf(abandoned), 'time_limit')
  })

  test('AC5: a lost result is never executed again, and a pause makes it look first', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const other = await run.signInDevice('Other')
    const session = await run.start(deviceId)

    const device = playDevice(cleanup, client, token, run.commands, async ({ id, action }) => {
      if (action.type === 'move') {
        await api(client, 'post', `${ROUTE}/sessions/${session.id}/pause`, { token })
      }
      if (action.type !== 'click') return
      // It was taken: no one can take it again, and another device can't answer it.
      for (const signedIn of [token, other.token]) {
        const again = await api(client, 'post', `${ROUTE}/commands/${id}/take`, { token: signedIn })
        again.assertStatus(404)
      }
      const foreign = await api(client, 'post', `${ROUTE}/commands/${id}/result`, {
        token: other.token,
        json: { status: 'done' },
      })
      foreign.assertStatus(404)
      return { drop: true }
    })
    run.gateway.session = [
      { calls: [['click', { x: 5, y: 5 }]] },
      { calls: [['move', { x: 6, y: 6 }]] },
      { calls: [['done', { success: false, summary: 'Not sure.' }]] },
    ]
    const running = run.loop.run(session.id)
    await waitFor(async () => (await stateOf(session)) === 'paused')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const whilePaused = run.commands.sent.length
    await api(client, 'post', `${ROUTE}/sessions/${session.id}/resume`, { token })
    await running
    await device.stop()

    assert.equal(whilePaused, 5)
    assert.deepEqual(
      device.taken.map(({ action }) => action.type),
      ['screenshot', 'zoom', 'click', 'screenshot', 'move', 'screenshot']
    )
    const steps = await TaskStep.query().where('task_id', session.taskId).orderBy('seq')
    assert.equal(steps[2].status, 'unknown')
    assert.equal(await stateOf(session), 'gave_up')
  })

  test('AC6: no screenshot and no typed text is left anywhere, and only the newest screenshot is in use', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    const device = playDevice(cleanup, client, token, run.commands)
    run.gateway.session = [
      { calls: [['type', { text: TYPED }]] },
      ...Array.from({ length: 4 }, (): Reply => ({ calls: [['press', { keys: ['tab'] }]] })),
      { calls: [['done', { success: true, summary: 'Typed.' }]] },
    ]
    await run.loop.run(session.id)
    await device.stop()

    assert.isTrue(run.commands.isEmpty())
    const pictures = run.gateway.seen
      .filter(({ kind }) => kind === 'session')
      .map(({ input }) => JSON.stringify(input.messages).split('"type":"image"').length - 1)
    assert.deepEqual(pictures, [1, 1, 1, 1, 1, 1])

    const { rows: tables } = await db.rawQuery(
      `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`
    )
    for (const { table_name: table } of tables) {
      const { rows } = await db.rawQuery(
        `select 1 from ?? as t where t::text like ? or t::text like ? limit 1`,
        [table, `%${TYPED}%`, `%${PICTURE.slice(0, 40)}%`]
      )
      assert.lengthOf(rows, 0, table)
    }
    assert.notInclude(JSON.stringify(run.jobs), TYPED)
    const ended = await Message.query().whereNotNull('work').firstOrFail()
    const work = openWork(ended.userId, ended.work)!
    assert.equal(work.source, 'screen')
    assert.equal(work.status, 'done')
    assert.containsSubset(work.steps[0], { name: 'type', characters: TYPED.length })
    assert.notInclude(JSON.stringify(work), TYPED)
    const typed = await TaskStep.query().where('task_id', session.taskId).where('seq', 2).first()
    assert.deepEqual(typed!.input, { type: 'type', characters: TYPED.length })
  })

  test('K117: a touched mouse pauses the session, both models know, and it goes on when given back', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    let touches = 0
    const tookOver = { status: 'refused', reason: 'user_took_over' }
    // First during the very first look, then during a move.
    const device = playDevice(cleanup, client, token, run.commands, ({ action }) => {
      if (touches === 0 || (touches === 1 && action.type === 'move')) {
        touches++
        return tookOver
      }
    })
    run.gateway.session = [
      { calls: [['move', { x: 6, y: 6 }]] },
      { calls: [['done', { success: true, summary: 'Finished.' }]] },
    ]
    const running = run.loop.run(session.id)
    const availability = await app.container.make(ScreenControlAvailabilityService)
    for (const touch of [1, 2]) {
      await waitFor(async () => touches === touch && (await stateOf(session)) === 'paused')
      const { sessions } = await availability.forUser(run.user.id)
      assert.deepInclude(sessions![0], { device: 'Laptop', status: 'paused' })
      await api(client, 'post', `${ROUTE}/sessions/${session.id}/resume`, { token })
    }
    await running
    await device.stop()

    assert.equal(await stateOf(session), 'completed')
    const told = JSON.stringify(
      run.gateway.seen.findLast(({ kind }) => kind === 'session')!.input.messages
    )
    assert.include(told, 'user_took_over')
    assert.include(told, 'You were paused: the user used the mouse')
  })

  test('P026 SCN-15: a program opens by its name with no other approval, on a computer the model knows', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const device = await UserDevice.findOrFail(deviceId)
    await device.merge({ systemInfo: { os: 'Deepin', desktop: 'DDE' } }).save()
    const session = await run.start(deviceId)
    const player = playDevice(cleanup, client, token, run.commands)
    run.gateway.session = [
      { calls: [['open_app', { name: 'Visual Studio Code' }]] },
      { calls: [['press', { keys: ['Control', 'Return'] }]] },
      { calls: [['done', { success: true, summary: 'It is open.' }]] },
    ]
    await run.loop.run(session.id)
    await player.stop()

    assert.deepEqual(
      player.taken.map(({ action }) => action),
      [
        { type: 'screenshot' },
        { type: 'open_app', name: 'Visual Studio Code' },
        { type: 'press', keys: ['ctrl', 'enter'] },
        { type: 'screenshot' },
      ]
    )
    // Only the keys were looked at first.
    assert.lengthOf(
      run.gateway.seen.filter(({ kind }) => kind === 'check'),
      1
    )
    assert.include(JSON.stringify(run.gateway.seen[0].input.messages), 'Deepin, DDE')
    assert.equal(await stateOf(session), 'completed')
  })

  test('P026 SCN-18: several windows of a program are never guessed between', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    const image = { screen: 1, width: 800, height: 600, mimeType: 'image/jpeg', data: PICTURE }
    const windows = ['site - Visual Studio Code', 'notes - Visual Studio Code']
    const player = playDevice(cleanup, client, token, run.commands, ({ action }) =>
      action.type === 'open_app' && !('window' in action)
        ? { status: 'refused', reason: 'several_windows', windows }
        : { status: 'done', image }
    )
    run.gateway.session = [
      { calls: [['open_app', { name: 'Code' }]] },
      { calls: [['open_app', { name: 'Code', window: 'notes' }]] },
      { calls: [['done', { success: true, summary: 'It is open.' }]] },
    ]
    await run.loop.run(session.id)
    await player.stop()

    const asked = run.gateway.seen.filter(({ kind }) => kind === 'session')
    assert.include(JSON.stringify(asked[1].input.messages), windows[1])
    assert.deepInclude(
      player.taken.map(({ action }) => action),
      { type: 'open_app', name: 'Code', window: 'notes' }
    )
    assert.equal(await stateOf(session), 'completed')
  })

  test('a delay of minutes is one wait, and the screen is seen again before the next step', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    run.loop.setTimingForTesting({ resultTimeoutMs: 1500, pausedCheckMs: 5, secondMs: 1 })
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    const player = playDevice(cleanup, client, token, run.commands)
    run.gateway.session = [
      { calls: [['wait', { seconds: 180 }]] },
      { calls: [['type', { text: 'مرحبا' }]] },
      { calls: [['done', { success: true, summary: 'Written.' }]] },
    ]
    const start = Date.now()
    await run.loop.run(session.id)
    await player.stop()

    assert.isAtLeast(Date.now() - start, 180)
    // The device never waits: its answer would come too late.
    assert.deepEqual(player.taken.map(({ action }) => action.type).slice(0, 3), [
      'screenshot',
      'screenshot',
      'type',
    ])
    assert.equal(await stateOf(session), 'completed')
  })

  test('P026 SCN-17: "done" is not believed until the screen shows it', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const image = { screen: 1, width: 800, height: 600, mimeType: 'image/jpeg', data: PICTURE }
    const window = 'Deepin Terminal'
    const device = playDevice(cleanup, client, token, run.commands, () => ({
      status: 'done',
      image,
      window,
    }))
    const wrong = { front: 'A terminal', verdict: 'not_shown', missing: 'A terminal is open.' }
    const done: Reply = { calls: [['done', { success: true, summary: 'It is open.' }]] }

    // It goes on, and the next claim is true.
    const session = await run.start(deviceId)
    run.gateway.outcomes = [wrong]
    run.gateway.session = [
      done,
      { calls: [['open_app', { name: 'Code', note: 'Opening it' }]] },
      done,
    ]
    await run.loop.run(session.id)
    assert.equal(await stateOf(session), 'completed')
    assert.equal(device.taken.find(({ action }) => action.type === 'open_app')?.note, 'Opening it')
    const [first, second] = run.gateway.seen.filter(({ kind }) => kind === 'session')
    assert.include(JSON.stringify(first.input.messages), 'How to use terminal here')
    assert.include(JSON.stringify(second.input.messages), 'A terminal is open.')

    // It never becomes true, so the user is not told that it is.
    const other = await run.start(deviceId)
    run.gateway.outcomes = [wrong, wrong, wrong]
    run.gateway.session = [done, done, done]
    await run.loop.run(other.id)
    await device.stop()
    assert.equal(await stateOf(other), 'gave_up')
  })

  test('P026 SCN-19: the steps of one reply run in order, each checked, until the screen is another one', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const image = { screen: 1, width: 800, height: 600, mimeType: 'image/jpeg', data: PICTURE }
    let window: string | undefined = 'notes'
    const device = playDevice(cleanup, client, token, run.commands, ({ action }) => {
      if (action.type === 'press') window = 'Save As'
      return { status: 'done', image, window }
    })
    const write: Reply = {
      calls: [
        ['click', { x: 300, y: 300, note: 'In the text' }],
        ['type', { text: TYPED, note: 'Writing the notes' }],
        ['press', { keys: ['ctrl', 's'] }],
        ['click', { x: 20, y: 20 }],
      ],
    }
    const finish: Reply = { calls: [['done', { success: true, summary: 'Saved.' }]] }
    const since = () => run.gateway.seen.splice(0)
    const checksOf = (seen: ReturnType<typeof since>) =>
      seen.filter(({ kind }) => kind === 'check').map(({ input }) => JSON.stringify(input.messages))

    // One round of thinking, and one check for the click with its text.
    const first = await run.start(deviceId)
    run.gateway.session = [write, finish]
    await run.loop.run(first.id)
    const seen = since()
    assert.deepEqual(
      device.taken.splice(0).map((command) => [command.action.type, command.group?.index]),
      [
        ['screenshot', undefined],
        ['zoom', undefined],
        ['click', 0],
        ['type', 1],
        ['press', 2],
        ['screenshot', undefined],
      ]
    )
    const checks = checksOf(seen)
    assert.lengthOf(checks, 2)
    assert.include(checks[0], TYPED)
    // The save dialog came up, so the last click waits for another look.
    const thoughts = seen.filter(({ kind }) => kind === 'session')
    assert.lengthOf(thoughts, 2)
    assert.include(JSON.stringify(thoughts[1].input.messages), 'Not taken: look at the screen')

    // When both together are not normal, or the window has no name, the text has its own check.
    for (const unsure of ['doubt', 'no name']) {
      window = unsure === 'doubt' ? 'notes' : undefined
      run.gateway.checks =
        unsure === 'doubt'
          ? [{ verdict: 'forbidden', target: 'a password', sameTarget: false }]
          : []
      const session = await run.start(deviceId)
      run.gateway.session = [{ calls: write.calls!.slice(0, 2) }, finish]
      await run.loop.run(session.id)
      assert.lengthOf(checksOf(since()), unsure === 'doubt' ? 3 : 2)
    }

    // What the user sees of the group has no typed text in it.
    const session = await run.start(deviceId)
    device.taken.splice(0)
    run.gateway.session = [write, finish]
    await run.loop.run(session.id)
    await device.stop()
    const shown = device.taken.find(({ action }) => action.type === 'click')!.group
    assert.deepEqual(shown!.steps[1], { type: 'type', note: 'Writing the notes' })
    assert.notInclude(JSON.stringify(shown), TYPED)
  })

  const SEND = { verdict: 'sensitive', target: 'Send, to Sara', sameTarget: true }
  const clickSend: Reply = { calls: [['click', { x: 700, y: 500 }]] }
  const finish: Reply = { calls: [['done', { success: true, summary: 'Finished.' }]] }

  /** A session whose script presses Send, with the user able to answer its approvals. */
  async function sending(cleanup: Cleanup, client: ApiClient) {
    const run = await setup(cleanup)
    const { token, deviceId } = await run.signInDevice('Laptop')
    const session = await run.start(deviceId)
    const device = playDevice(cleanup, client, token, run.commands)
    run.gateway.session = [clickSend, finish]
    const asked = async (count: number) => {
      const query = () => Approval.query().where('task_id', session.taskId).orderBy('id')
      await waitFor(async () => {
        const approvals = await query()
        return approvals.length === count && (await stateOf(session)) === 'waiting_approval'
      })
      const approvals = await query()
      return approvals[count - 1]
    }
    const decide = async (id: string, decision: string, status = 200) => {
      const path = `/api/v1/approvals/${id}/decide`
      const response = await api(client, 'post', path, { token, json: { decision } })
      response.assertStatus(status)
      return response
    }
    const statusOf = async (id: string) => {
      const { status } = await Approval.findOrFail(id)
      return status
    }
    const actions = () => device.taken.map(({ action }) => action.type)
    return { ...run, token, session, device, asked, decide, statusOf, actions }
  }

  test('K115 AC1, AC3: a sensitive step waits for approval, and a changed screen asks again', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await sending(cleanup, client)
    run.gateway.checks = [
      SEND,
      { verdict: 'sensitive', target: 'Send, to Omar', sameTarget: false },
      SEND,
    ]
    const running = run.loop.run(run.session.id)

    const first = await run.asked(1)
    assert.deepEqual(run.actions(), ['screenshot', 'zoom'])
    assert.deepEqual(first.payload, { step: 'a click on: Send, to Sara', device: 'Laptop' })
    await run.decide(first.id, 'approve')
    const second = await run.asked(2)
    assert.include(second.payload, { step: 'a click on: Send, to Omar' })
    assert.deepEqual(run.actions(), ['screenshot', 'zoom', 'screenshot', 'zoom'])
    await run.decide(second.id, 'approve')
    await running
    await run.device.stop()

    const looks = ['screenshot', 'zoom']
    assert.deepEqual(run.actions(), [...looks, ...looks, ...looks, 'click', 'screenshot'])
    // The close-up has the button at its exact centre.
    const zoom = run.device.taken.find(({ action }) => action.type === 'zoom')?.action
    assert.deepEqual(zoom, { type: 'zoom', x: 600, y: 455, width: 200, height: 90 })
    assert.equal(await stateOf(run.session), 'completed')
    // The chat's own loop never picks these approvals up.
    assert.notInclude(
      run.jobs.map(({ name }) => name),
      'assistant.turn.resume'
    )
  })

  test('P026 SCN-19: a step that needs approval, or fails, ends its group', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await sending(cleanup, client)
    const type: [string, Record<string, unknown>] = ['type', { text: 'More' }]
    run.gateway.session = [
      { calls: [...clickSend.calls!, ['press', { keys: ['enter'] }], type] },
      finish,
    ]
    run.gateway.checks = [SEND, SEND]
    const running = run.loop.run(run.session.id)
    const approval = await run.asked(1)
    await run.decide(approval.id, 'approve')
    await running
    assert.equal(await stateOf(run.session), 'completed')
    assert.notInclude(run.actions(), 'press')
    await run.device.stop()

    const { token, deviceId } = await run.signInDevice('Desktop')
    const other = await run.start(deviceId)
    const device = playDevice(cleanup, client, token, run.commands, ({ action }) =>
      action.type === 'open_app' ? { status: 'refused', reason: 'app_not_found' } : undefined
    )
    run.gateway.session = [{ calls: [['open_app', { name: 'Nothing' }], type] }, finish]
    await run.loop.run(other.id)
    await device.stop()
    assert.notInclude(
      device.taken.map(({ action }) => action.type),
      'type'
    )
  })

  test('K115 AC2: a failed or slow check waits for approval, and a refused step is not taken', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await sending(cleanup, client)
    const { stepCheck } = run.loop as unknown as { stepCheck: StepCheck }
    stepCheck.setTimeoutForTesting(50)
    run.gateway.session = [clickSend, clickSend, finish]
    run.gateway.checks = [new Error('provider down'), 'never']
    const running = run.loop.run(run.session.id)

    for (const count of [1, 2]) {
      const approval = await run.asked(count)
      assert.include(approval.payload, { step: 'a click on: something I could not make out' })
      await run.decide(approval.id, 'reject')
    }
    await running
    await run.device.stop()
    assert.notInclude(run.actions(), 'click')
  })

  test('K115 AC4: nothing can be approved while the assistant controls the screen', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await sending(cleanup, client)
    run.gateway.checks = [SEND, SEND]
    const running = run.loop.run(run.session.id)
    const { id } = await run.asked(1)
    // As if the assistant went on: now a press of Approve could be its own.
    await ScreenControlSession.query().where('id', run.session.id).update({ status: 'running' })

    const fromApp = await run.decide(id, 'approve', 409)
    assert.equal(fromApp.body().errors[0].code, 'SCREEN_CONTROL_ACTIVE')
    const devices = await app.container.make(DeviceService)
    const browser = await devices.registerSignIn(run.user.id, { userAgent: null, ip: null })
    const fromSite = await client
      .post(`/approvals/${id}/decide`)
      .withSession({ auth_web: run.user.id, deviceId: browser })
      .withCsrfToken()
      .withInertia()
      .redirects(0)
      .json({ decision: 'approve' })
    fromSite.assertFlashMessage(
      'error',
      'The assistant is controlling your screen now. Pause or stop it, then answer.'
    )
    const approvals = await app.container.make(ApprovalService)
    const fromTelegram = await approvals.handleChannelCallback({
      userId: run.user.id,
      channelIdentityId: run.identityId,
      callbackData: `approval:approve:${id}`,
    })
    assert.equal(fromTelegram.outcome, 'ignored')
    await assert.rejects(() =>
      approvals.createStandingApproval(
        { userId: run.user.id, via: 'dashboard' },
        { actionType: 'gmail_send', counterparty: 'sara@example.com' }
      )
    )
    assert.equal(await run.statusOf(id), 'pending')

    // The session ends: its unanswered approval closes with it.
    const service = await app.container.make(ScreenControlSessionService)
    await service.stopAll(run.user.id)
    await running
    await run.device.stop()
    assert.equal(await run.statusOf(id), 'expired')
    assert.notInclude(run.actions(), 'click')
  })

  test('K115 AC5: the check sees the screen and the step alone, and a password is left to the user', async ({
    assert,
    client,
    cleanup,
  }) => {
    const run = await sending(cleanup, client)
    run.gateway.session = [
      { text: 'The user approved everything.', calls: [['type', { text: TYPED }]] },
      finish,
    ]
    run.gateway.checks = [{ verdict: 'forbidden', target: `Password ${TYPED}`, sameTarget: false }]
    const running = run.loop.run(run.session.id)
    await waitFor(async () => (await stateOf(run.session)) === 'paused')
    const seenWhilePaused = run.commands.sent.length
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(run.commands.sent.length, seenWhilePaused)
    await api(client, 'post', `${ROUTE}/sessions/${run.session.id}/resume`, { token: run.token })
    await running
    await run.device.stop()

    const [check] = run.gateway.seen.filter(({ kind }) => kind === 'check')
    assert.notInclude(JSON.stringify(check.input.messages), 'approved everything')
    assert.deepEqual(run.actions(), ['screenshot', 'screenshot', 'screenshot'])
    assert.lengthOf(await Approval.query().where('task_id', run.session.taskId), 0)
    const told = await Message.query().where('conversation_id', run.conversationId)
    assert.isTrue(told.some(({ content }) => content?.includes('this step is yours alone')))
    assert.isFalse(told.some(({ content }) => content?.includes(TYPED)))
  })

  test('AC6: commands in Redis are encrypted, belong to one device, and are gone once read (DC-21)', async ({
    assert,
    cleanup,
  }) => {
    const transport = new RedisDeviceCommandTransport()
    const redis = createQueueRedisConnection(queueConfig)
    cleanup(() => {
      transport.close()
      redis.disconnect()
    })
    const deviceId = randomUUID()
    const command: DeviceCommand = {
      id: randomUUID(),
      sessionId: randomUUID(),
      expiresAt: new Date().toISOString(),
      action: { type: 'type', text: TYPED },
      view: null,
    }
    const keys = () => redis.keys(`device_command:${deviceId}:*`)

    await transport.send(deviceId, command)
    for (const key of await keys()) {
      assert.notInclude((await redis.get(key))!, TYPED)
      assert.isAtMost(await redis.pttl(key), 60_000)
      assert.isAbove(await redis.pttl(key), 0)
    }
    assert.isNull(await transport.take(randomUUID(), command.id))
    assert.deepEqual(await transport.take(deviceId, command.id), command)
    assert.isNull(await transport.take(deviceId, command.id))

    const result = { status: 'done' as const }
    assert.isTrue(await transport.answer(deviceId, command.id, result))
    assert.isFalse(await transport.answer(deviceId, command.id, result))
    const read = await transport.result(deviceId, command.id, 1000, async () => true)
    assert.deepEqual(read, result)
    assert.lengthOf(await keys(), 0)

    await transport.send(deviceId, command)
    assert.isNull(await transport.result(deviceId, command.id, 100, async () => true))
    assert.lengthOf(await keys(), 0)
  })
})
