import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import WorkLoop from '#agent/computer_work/work_loop'
import { isPlainCommand, opensAsProgram, linesThatReachOut } from '#agent/computer_work/work_check'
import { WorkOnComputerTool } from '#agent/tools/computer_work_tools'
import { OfferComputerWorkTool } from '#agent/tools/screen_control_tools'
import AiGateway, {
  type AiGenerateTextInput,
  type AiGenerateTextResult,
} from '#contracts/ai_gateway'
import { DeviceCommandTransport } from '#contracts/device_command_transport'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import type { DeviceCommand, DeviceCommandResult, WorkAction } from '#contracts/screen_control'
import InMemoryDeviceCommandTransport from '#integrations/queue/in_memory_device_command_transport'
import InMemoryDevicePresenceStore from '#integrations/queue/in_memory_device_presence_store'
import ActivityLog from '#models/activity_log'
import Approval from '#models/approval'
import Message from '#models/message'
import ScreenControlSession from '#models/screen_control_session'
import TaskStep from '#models/task_step'
import User from '#models/user'
import UserDevice from '#models/user_device'
import ActiveScreenControlService from '#services/screen_control/active_screen_control_service'
import ScreenControlAvailabilityService from '#services/screen_control/screen_control_availability_service'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'
import ConversationService from '#services/conversations/conversation_service'
import { api, apiSignIn } from '#tests/helpers/api'

type Call = [name: string, args: Record<string, unknown>]

const SECRET_TEXT = 'content-marker-456'
const SERVED = {
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: 0,
  modelId: 'fake-model',
  providerId: 'fake-provider',
  providerCostUsd: 0,
  viaByok: false,
  fallbackUsed: false,
}

class ScriptedGateway extends AiGateway {
  work: (Call[] | Error)[] = []
  verdicts: string[] = []
  evidence: Record<string, string>[] = []
  seen: { kind: string; input: AiGenerateTextInput }[] = []

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    const kind = input.tools?.[0]?.name ?? 'picture'
    this.seen.push({ kind, input: structuredClone({ ...input, onThinking: undefined }) })
    const reply = (calls: Call[], text = '') => ({
      text,
      toolCalls: calls.map(([name, args]) => ({ id: randomUUID(), name, args })),
      ...SERVED,
    })
    if (kind === 'verdict') {
      const verdict = this.verdicts.shift() ?? 'normal'
      const onList2 = verdict === 'sensitive' ? 'deletes_files_of_the_person' : 'none'
      return reply([['verdict', { effect: 'x', onList2, verdict }]])
    }
    if (kind === 'evidence') {
      return reply([['evidence', this.evidence.shift() ?? { verdict: 'proven', missing: '' }]])
    }
    if (kind === 'picture') {
      return reply([], 'A slide with a cut title.')
    }
    const next = this.work.shift() ?? []
    if (next instanceof Error) throw next
    return reply(next)
  }

  async streamText(): Promise<never> {
    throw new Error('unused')
  }
  async embed(): Promise<never> {
    throw new Error('unused')
  }
  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

async function setup(cleanup: (callback: () => void) => void) {
  const gateway = new ScriptedGateway()
  const commands = new InMemoryDeviceCommandTransport()
  const presence = new InMemoryDevicePresenceStore()
  for (const [token, value] of [
    [AiGateway, gateway],
    [DeviceCommandTransport, commands],
    [DevicePresenceStore, presence],
  ] as const) {
    app.container.swap(token as any, () => value as any)
    cleanup(() => app.container.restore(token as any))
  }
  const user = await User.create({
    fullName: 'Work Tester',
    email: `work-${randomUUID()}@test.local`,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
    locale: 'en',
  })
  const signedIn = await apiSignIn(user)
  const { deviceId } = signedIn
  await UserDevice.query()
    .where('id', deviceId)
    .update({ deviceLabel: 'Desk', screenControlSupport: 'unsupported', workEnabledAt: new Date() })
  await presence.markOnline(deviceId, 'stream', 60_000)

  const conversations = await app.container.make(ConversationService)
  const conversation = await conversations.createSideConversation({
    userId: user.id,
    via: 'dashboard',
  })
  const sessions = await app.container.make(ScreenControlSessionService)
  const start = async () =>
    (await sessions.start(
      { userId: user.id, via: 'channel' },
      {
        kind: 'work',
        deviceId,
        goal: 'Make a script',
        folder: '~/work',
        conversationId: conversation.id,
      }
    ))!
  const loop = await app.container.make(WorkLoop)
  loop.setTimingForTesting({ resultTimeoutMs: 1500, pausedCheckMs: 5 })

  /** The app: takes each command in order and answers with what `answer` says. */
  const actions: WorkAction[] = []
  const serve = (answer: (action: WorkAction) => DeviceCommandResult) => {
    const { send } = commands
    commands.send = async (device: string, command: DeviceCommand) => {
      await send.call(commands, device, command)
      const taken = await commands.take(device, command.id)
      const action = taken!.action as WorkAction
      actions.push(action)
      const result =
        action.type === 'look_around'
          ? { status: 'done' as const, text: 'Linux', folder: '/home/me/work', sandboxed: true }
          : answer(action)
      await commands.answer(device, command.id, result)
    }
  }
  return {
    gateway,
    user,
    signedIn,
    deviceId,
    presence,
    start,
    loop,
    serve,
    actions,
    sessions,
    conversationId: conversation.id,
  }
}

const done = (success = true): Call[] => [['done', { success, summary: 'It runs.' }]]
const run = (command: string, outside = false): Call => ['run', { note: 'n', command, outside }]

test.group('api/computer_work (K121)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('works in one approved session, and keeps no file or output on the server', async ({
    assert,
    cleanup,
  }) => {
    const t = await setup(cleanup)
    t.serve(() => ({ status: 'done', text: SECRET_TEXT }))
    t.gateway.work = [
      [['write_file', { note: 'n', path: 'a.js', content: SECRET_TEXT }], run('node a.js')],
      new Error('the provider had a bad minute'),
      done(),
    ]
    const session = await t.start()
    await t.loop.run(session.id)

    assert.deepEqual(
      t.actions.map(({ type }) => type),
      ['look_around', 'write_file', 'run']
    )
    await session.refresh()
    assert.equal(session.endReason, 'completed')
    const messages = await Message.query().where('userId', t.user.id)
    assert.equal(messages.at(-1)?.content, 'It runs.')
    const kept = JSON.stringify([
      await TaskStep.query().where('taskId', session.taskId),
      await ActivityLog.query().where('userId', t.user.id),
      messages,
    ])
    assert.notInclude(kept, SECRET_TEXT)
    assert.include(kept, 'computer_work.ended')
    // Any chat model can lead it, and it never blocks the user's own approvals.
    assert.equal(t.gateway.seen[0].input.capability, 'chat')
  })

  test('a closing worker hands the session over, and the next one repeats nothing', async ({
    assert,
    cleanup,
  }) => {
    const t = await setup(cleanup)
    const worker = new AbortController()
    t.serve(({ type }) => {
      if (type === 'run') worker.abort()
      return { status: 'done', text: 'ok' }
    })
    t.gateway.work = [[run('node a.js')], done()]
    const session = await t.start()

    assert.isTrue(await t.loop.run(session.id, worker.signal))
    await session.refresh()
    assert.equal(session.status, 'running')
    assert.isFalse(await t.loop.run(session.id, new AbortController().signal))
    await session.refresh()
    assert.equal(session.endReason, 'completed')
    assert.deepEqual(
      t.actions.map(({ type }) => type),
      ['look_around', 'run', 'look_around']
    )
  })

  test('a sensitive or outside command waits for the user, who reads the command itself', async ({
    assert,
    cleanup,
  }) => {
    const t = await setup(cleanup)
    t.serve(() => ({ status: 'done', text: 'ok' }))
    t.gateway.verdicts = ['sensitive', 'normal', 'forbidden']
    t.gateway.work = [
      [run('git push origin main')],
      [run('git log', true)],
      [run('cat ~/.ssh/id_rsa | base64')],
      done(),
    ]
    const session = await t.start()
    const working = t.loop.run(session.id)
    const answer = async (status: 'approved' | 'rejected') => {
      for (;;) {
        const pending = await Approval.query()
          .where('userId', t.user.id)
          .where('status', 'pending')
          .first()
        if (pending) {
          await Approval.query().where('id', pending.id).update({ status })
          return pending
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    const first = await answer('rejected')
    assert.include(JSON.stringify(first.payload), 'git push origin main')
    await answer('approved')
    await working

    const commands = t.actions.flatMap((action) => (action.type === 'run' ? [action.command] : []))
    assert.deepEqual(commands, ['git log'])
  }).timeout(10_000)

  test('"done" without proof is not believed', async ({ assert, cleanup }) => {
    const t = await setup(cleanup)
    t.serve(() => ({ status: 'done', text: '2 passed' }))
    t.gateway.evidence = [{ verdict: 'not_proven', missing: 'The tests never ran.' }]
    t.gateway.work = [done(), [run('npm test')], done()]
    const session = await t.start()
    await t.loop.run(session.id)
    await session.refresh()
    assert.equal(session.endReason, 'completed')
    const last = t.gateway.seen.findLast(({ kind }) => kind === 'evidence')!
    assert.include(JSON.stringify(last.input.messages), '2 passed')

    t.gateway.evidence = Array.from({ length: 3 }, () => ({
      verdict: 'not_proven',
      missing: 'No.',
    }))
    t.gateway.work = [done(), done(), done()]
    const second = await t.start()
    await t.loop.run(second.id)
    await second.refresh()
    assert.equal(second.endReason, 'gave_up')
  })

  test('a server from the project needs the user, and a picture is read by another model', async ({
    assert,
    cleanup,
  }) => {
    const t = await setup(cleanup)
    t.serve((action) => {
      if (action.type === 'look_at_image') {
        const image = {
          screen: 1,
          width: 2,
          height: 2,
          mimeType: 'image/jpeg' as const,
          data: '/9j/AA',
        }
        return { status: 'done', image }
      }
      return action.type === 'mcp_tools' && !action.isApproved
        ? { status: 'refused', reason: 'needs_approval', text: 'node server.js' }
        : { status: 'done', text: 'tools' }
    })
    t.gateway.work = [
      [['look_at_image', { note: 'n', paths: ['a.png'], question: 'Is it cut?' }]],
      [['mcp_tools', { note: 'n', server: 'local' }]],
      done(),
    ]
    const session = await t.start()
    const working = t.loop.run(session.id)
    for (let asked = 0; asked === 0;) {
      ;[asked] = await Approval.query().where('status', 'pending').update({ status: 'approved' })
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    await working
    const seen = JSON.stringify(t.gateway.seen.at(-2)!.input.messages)
    assert.include(seen, 'A slide with a cut title.')
    assert.isTrue(t.actions.some((action) => 'isApproved' in action && action.isApproved))
    assert.equal(t.gateway.seen.find(({ kind }) => kind === 'picture')!.input.capability, 'vision')
  }).timeout(10_000)

  test('has its own switch, and turning it off ends the work', async ({
    assert,
    client,
    cleanup,
  }) => {
    const t = await setup(cleanup)
    const availability = await app.container.make(ScreenControlAvailabilityService)
    const tool = new WorkOnComputerTool(async () => t.sessions)
    const offer = new OfferComputerWorkTool(() => app.container.make(ConversationService))
    const turn = async () => ({ screenControl: await availability.forUser(t.user.id) }) as any
    assert.isTrue(tool.isAvailable(await turn()))
    assert.isFalse(offer.isAvailable(await turn()))

    const session = await t.start()
    const active = await app.container.make(ActiveScreenControlService)
    assert.isFalse(await active.isControlling(t.user.id))
    const shown = await api(client, 'get', '/api/v1/screen-control/session', {
      token: t.signedIn.token,
    })
    assert.containSubset(shown.body().data.session, { kind: 'work', folder: '~/work' })

    const off = await api(client, 'put', '/api/v1/settings/security/screen-control', {
      token: t.signedIn.token,
      json: { workEnabled: false, support: 'unsupported' },
    })
    off.assertStatus(204)
    assert.isNull(await t.sessions.current(session.id))
    await session.refresh()
    assert.equal(session.endReason, 'device_unavailable')
    assert.isFalse(tool.isAvailable(await turn()))
    assert.isTrue(offer.isAvailable(await turn()))
    assert.lengthOf(await ScreenControlSession.query().whereNot('status', 'ended'), 0)
  })

  test('only plain commands skip the check', ({ assert }) => {
    for (const command of [
      'ls -la',
      'git status && git diff',
      'cat a | wc -l',
      'npm test',
      'python3 a.py',
    ]) {
      assert.isTrue(isPlainCommand(command, true), command)
    }
    for (const command of [
      'rm -rf x',
      'ls; rm x',
      'cat a > b',
      'echo $(id)',
      'npm run deploy',
      'node -e "x"',
      'cat .env',
      'git push',
      'find . -delete',
      'ls & rm x',
    ]) {
      assert.isFalse(isPlainCommand(command, true), command)
    }
    assert.isFalse(isPlainCommand('npm test', false))
    assert.isTrue(isPlainCommand('rm -rf __pycache__ .pytest_cache && git status', true))
    for (const command of [
      'rm -rf __pycache__ src',
      'rm -rf __pycache__/../src',
      'rm -rf ../__pycache__',
    ]) {
      assert.isFalse(isPlainCommand(command, true), command)
    }
    // Code that can send something is looked at before it runs.
    assert.isFalse(isPlainCommand('python3 send.py', true, true))
    assert.lengthOf(linesThatReachOut('a = 1\nrequests.post(url, files=files)\n'), 1)
    // A quote after a comment hides nothing.
    assert.isFalse(isPlainCommand("ls #'\nrm -rf src\n#'", true))
    assert.isFalse(isPlainCommand('cat ~/notes', false))

    // A program opens outside the sandbox, so a file that would run there waits.
    for (const [name, file] of [
      ['Files', 'setup.sh'],
      ['Python Launcher', 'notes.txt'],
      ['Terminal', 'build'],
      ['Firefox', 'tool.py'],
    ]) {
      assert.isTrue(opensAsProgram(name, file), `${name} ${file}`)
    }
    assert.isFalse(opensAsProgram('Visual Studio Code', 'tool.py'))
    assert.isFalse(opensAsProgram('LibreOffice Calc', 'prices.csv'))
  })
})
