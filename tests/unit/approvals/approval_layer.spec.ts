import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import Message from '#models/message'
import Task from '#models/task'
import TaskStep from '#models/task_step'
import Approval from '#models/approval'
import ApprovalDelivery from '#models/approval_delivery'
import StandingApproval from '#models/standing_approval'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import ConversationService from '#services/conversations/conversation_service'
import AssistantRunService from '#services/conversations/assistant_run_service'
import OutboundDeliveryService, {
  type OutboundIdentity,
} from '#services/channels/outbound_delivery_service'
import ApprovalService from '#services/approvals/approval_service'
import { canonicalPayloadHash } from '#services/approvals/payload_hash'
import AiGateway, {
  type AiGenerateTextInput,
  type AiGenerateTextResult,
  type AiStreamTextInput,
  type AiStreamTextResult,
  type AiTokenUsage,
  type AiToolCall,
} from '#contracts/ai_gateway'
import {
  ChannelSender,
  type EditTextOptions,
  type SendTextOptions,
  type OutboundButton,
} from '#contracts/channel_sender'
import { OutboundStateStore } from '#contracts/outbound_state_store'
import { LiveUpdates, type AssistantExpressionUpdate } from '#contracts/live_updates'
import { ConversationLockStore } from '#contracts/conversation_lock_store'
import { PinnedToolsStore } from '#contracts/pinned_tools_store'
import type { AssistantTool } from '#contracts/assistant_tool'
import AssistantToolRegistry from '#agent/tools/registry'
import InMemoryOutboundStateStore from '#integrations/queue/in_memory_outbound_state_store'
import InMemoryConversationLockStore from '#integrations/queue/in_memory_conversation_lock_store'
import InMemoryPinnedToolsStore from '#integrations/queue/in_memory_pinned_tools_store'
import UsageRecordRepository from '#repositories/ai/usage_record_repository'
import { assistantResumeJob } from '#jobs/conversations/assistant_resume_job'
import { telegramInboundJob } from '#jobs/channels/telegram_inbound_job'
import { sendOutboundJob } from '#jobs/channels/send_outbound_job'
import { expireApprovalsJob } from '#jobs/approvals/expire_approvals_job'
import PasswordSharingRefusedException from '#exceptions/approvals/password_sharing_refused_exception'
import ApprovalNotFoundException from '#exceptions/approvals/approval_not_found_exception'
import StandingApprovalValidationException from '#exceptions/approvals/standing_approval_validation_exception'
import ApprovalTransformer from '#transformers/approvals/approval_transformer'
import RunRepository from '#repositories/conversations/run_repository'

const PASSWORD = 'secret-password'
const DEFAULT_USAGE: AiTokenUsage = { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }

interface LegBehavior {
  chunks?: string[]
  toolCalls?: AiToolCall[]
  usage?: AiTokenUsage
}

interface RecordedInput {
  messages: AiGenerateTextInput['messages']
  taskId: string | null
}

/** Scripted gateway (K039 pattern): each call consumes one leg. */
class FakeGateway extends AiGateway {
  legs: LegBehavior[] = []
  inputs: RecordedInput[] = []
  modelId: string | null = null
  private usageRepository = new UsageRecordRepository()

  private record(input: AiGenerateTextInput): LegBehavior {
    this.inputs.push({
      messages: JSON.parse(JSON.stringify(input.messages)) as AiGenerateTextInput['messages'],
      taskId: input.taskId ?? null,
    })
    return this.legs.shift() ?? { chunks: ['fake reply'] }
  }

  private async writeUsage(input: AiGenerateTextInput, usage: AiTokenUsage): Promise<void> {
    if (!this.modelId) {
      return
    }
    await this.usageRepository.append({
      userId: input.userId,
      taskId: input.taskId ?? null,
      modelId: this.modelId,
      kind: 'chat',
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      audioSeconds: null,
      providerCostUsd: '0.000000',
      viaByok: false,
      fallbackUsed: false,
    })
  }

  async generateText(input: AiGenerateTextInput): Promise<AiGenerateTextResult> {
    const leg = this.record(input)
    const usage = leg.usage ?? DEFAULT_USAGE
    await this.writeUsage(input, usage)
    return {
      text: (leg.chunks ?? []).join(''),
      toolCalls: leg.toolCalls ?? [],
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      modelId: this.modelId ?? 'fake-model',
      providerId: 'fake-provider',
      providerCostUsd: 0,
      viaByok: false,
      fallbackUsed: false,
    }
  }

  async streamText(input: AiStreamTextInput): Promise<AiStreamTextResult> {
    const leg = this.record(input)
    const usage = leg.usage ?? DEFAULT_USAGE
    const usageResolver = Promise.withResolvers<AiTokenUsage>()
    const toolCallsResolver = Promise.withResolvers<AiToolCall[]>()
    usageResolver.promise.catch(() => {})
    toolCallsResolver.promise.catch(() => {})
    const gateway = this

    async function* generate(): AsyncGenerator<string> {
      for (const chunk of leg.chunks ?? []) {
        yield chunk
      }
      await gateway.writeUsage(input, usage)
      usageResolver.resolve(usage)
      toolCallsResolver.resolve(leg.toolCalls ?? [])
    }

    return {
      textStream: generate(),
      usage: usageResolver.promise.then((resolved) => ({
        ...resolved,
        modelId: gateway.modelId ?? 'fake-model',
        providerId: 'fake-provider',
        providerCostUsd: 0,
        viaByok: false,
        fallbackUsed: false,
      })),
      toolCalls: toolCallsResolver.promise,
    }
  }

  async embed(): Promise<never> {
    throw new Error('embed not used in approval tests')
  }

  async listProviderModelIds(): Promise<string[]> {
    return []
  }
}

interface SenderCall {
  method: 'sendText' | 'editText' | 'answerCallbackQuery'
  text?: string
  externalMessageId?: string
  callbackId?: string
  buttons?: readonly OutboundButton[]
}

class RecordingSender extends ChannelSender {
  calls: SenderCall[] = []
  private nextId = 77

  async sendText(_externalChatId: string, text: string, options?: SendTextOptions) {
    const externalMessageId = String(this.nextId++)
    this.calls.push({ method: 'sendText', text, externalMessageId, buttons: options?.buttons })
    return { externalMessageId }
  }

  async editText(
    _externalChatId: string,
    externalMessageId: string,
    text: string,
    options?: EditTextOptions
  ) {
    this.calls.push({ method: 'editText', text, externalMessageId, buttons: options?.buttons })
  }

  async answerCallbackQuery(callbackId: string, text?: string) {
    this.calls.push({ method: 'answerCallbackQuery', callbackId, text })
  }

  async sendTyping() {}

  async deleteMessage() {}
}

interface EnqueueCall {
  jobName: string
  payload: Record<string, unknown>
  options: Record<string, unknown>
}

type Cleanup = (callback: () => void | Promise<void>) => void

function recordEnqueues(cleanup: Cleanup): Promise<EnqueueCall[]> {
  return (async () => {
    const calls: EnqueueCall[] = []
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async (
      jobName: string,
      payload: unknown,
      options?: Record<string, unknown>
    ) => {
      calls.push({
        jobName,
        payload: payload as Record<string, unknown>,
        options: options ?? {},
      })
      return { id: 'recorded-job' } as never
    }) as typeof queue.enqueue
    cleanup(() => {
      queue.enqueue = originalEnqueue
    })
    return calls
  })()
}

async function makeFakeModelId(): Promise<string> {
  const provider = await AiProvider.create({
    name: 'Approval Fake Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: null,
    enabled: true,
  })
  const model = await AiModel.create({
    providerId: provider.id,
    modelKey: 'fake-approval-model',
    capabilities: ['chat'],
    priceTier: '1',
    priority: 0,
    costInputPerMtok: '1',
    costOutputPerMtok: '1',
    costCachePerMtok: '0',
    costPerMinute: null,
    embeddingDims: 1024,
    enabled: true,
    missingSince: null,
  })
  return model.id
}

interface ApprovalSetup {
  gateway: FakeGateway
  sender: RecordingSender
  enqueues: EnqueueCall[]
}

async function setupApprovals(
  cleanup: Cleanup,
  tools: AssistantTool[] = []
): Promise<ApprovalSetup> {
  const gateway = new FakeGateway()
  gateway.modelId = await makeFakeModelId()
  const sender = new RecordingSender()
  const registry = new AssistantToolRegistry()
  for (const tool of tools) {
    registry.register(tool)
  }

  const outboundStore = new InMemoryOutboundStateStore()
  app.container.swap(AiGateway, () => gateway)
  app.container.swap(ChannelSender, () => sender)
  app.container.swap(OutboundStateStore, () => outboundStore)
  app.container.swap(ConversationLockStore, () => new InMemoryConversationLockStore())
  app.container.swap(PinnedToolsStore, () => new InMemoryPinnedToolsStore())
  app.container.swap(AssistantToolRegistry, () => registry)
  cleanup(() => {
    app.container.restore(AiGateway)
    app.container.restore(ChannelSender)
    app.container.restore(OutboundStateStore)
    app.container.restore(ConversationLockStore)
    app.container.restore(PinnedToolsStore)
    app.container.restore(AssistantToolRegistry)
  })

  const outbound = await app.container.make(OutboundDeliveryService)
  outbound.setClockForTesting(
    () => 1_000_000,
    async () => {}
  )
  app.container.swap(OutboundDeliveryService, () => outbound)
  cleanup(() => app.container.restore(OutboundDeliveryService))

  const enqueues = await recordEnqueues(cleanup)
  return { gateway, sender, enqueues }
}

async function makeChannelUser(): Promise<{
  user: User
  identity: OutboundIdentity
  identityRow: ChannelIdentity
  conversationId: string
}> {
  const suffix = Math.random().toString(36).slice(2)
  const user = await User.create({
    fullName: 'Approval User',
    email: `approval-${suffix}@k040-test.local`,
    password: PASSWORD,
    locale: 'en',
    timezone: 'Europe/Berlin',
  })
  const identityRow = await ChannelIdentity.create({
    userId: user.id,
    channel: 'telegram',
    externalId: `ext-${suffix}`,
    displayName: null,
    notificationsEnabled: true,
    approvalsEnabled: true,
    linkedAt: DateTime.now(),
  })
  const conversations = await app.container.make(ConversationService)
  const conversation = await db.transaction((trx) =>
    conversations.getOrCreateChannelConversation(user.id, identityRow.id, trx)
  )
  return {
    user,
    identityRow,
    identity: {
      id: identityRow.id,
      userId: user.id,
      channel: 'telegram',
      externalId: identityRow.externalId,
      notificationsEnabled: true,
      approvalsEnabled: true,
    },
    conversationId: conversation.id,
  }
}

async function appendUser(
  userId: string,
  conversationId: string,
  content: string
): Promise<Message> {
  const conversations = await app.container.make(ConversationService)
  return conversations.appendMessage(
    { userId, via: 'channel' },
    { conversationId, role: 'user', inputType: 'text', content, channel: 'telegram' }
  )
}

async function assistantMessages(conversationId: string): Promise<Message[]> {
  return Message.query()
    .where('conversation_id', conversationId)
    .where('role', 'assistant')
    .orderBy('created_at', 'asc')
}

function sensitiveTool(
  name: string,
  onExecute: (args: Record<string, unknown>) => void,
  validator?: AssistantTool['parametersValidator']
): AssistantTool {
  return {
    name,
    category: 'gmail',
    description: `Fake sensitive tool ${name}`,
    sensitive: true,
    execution: 'inline',
    parametersSchema: { type: 'object', properties: {} },
    parametersValidator:
      validator ??
      vine.create({
        to: vine.string().optional(),
        subject: vine.string().optional(),
        body: vine.string().optional(),
        amountMinor: vine.number().optional(),
        currency: vine.string().optional(),
      }),
    async execute(_ctx, args) {
      onExecute(args)
      return { done: true }
    },
  }
}

const EMAIL_ARGS = { to: 'a@example.test', subject: 'Hi', body: 'hello there' }

/** Parks one sensitive call end-to-end through the run loop. */
async function parkSensitiveCall(args: {
  gateway: FakeGateway
  identity: OutboundIdentity
  user: User
  conversationId: string
  toolName: string
  toolArgs: Record<string, unknown>
  callId?: string
}): Promise<{ taskId: string; stepId: string; approvalId: string }> {
  args.gateway.legs.push({
    chunks: [],
    toolCalls: [{ id: args.callId ?? 'call-1', name: args.toolName, args: args.toolArgs }],
  })
  const message = await appendUser(args.user.id, args.conversationId, 'do the thing')
  const runService = await app.container.make(AssistantRunService)
  const outcome = await runService.runTurn({
    userId: args.user.id,
    conversationId: args.conversationId,
    triggerMessageId: message.id,
    identity: args.identity,
  })
  if (outcome !== 'parked') {
    throw new Error(`expected parked outcome, got ${outcome}`)
  }
  const task = await Task.query().where('conversation_id', args.conversationId).firstOrFail()
  const approval = await Approval.query().where('task_id', task.id).firstOrFail()
  return { taskId: task.id, stepId: approval.taskStepId, approvalId: approval.id }
}

/** Runs recorded outbound jobs (approval sends/edits) through the real job handler. */
async function pumpOutbound(enqueues: EnqueueCall[], onlyKeyPrefix?: string): Promise<number> {
  let pumped = 0
  for (const call of enqueues) {
    if (call.jobName !== 'channel.telegram.outbound') {
      continue
    }
    const deliveryKey = String(call.payload.deliveryKey ?? '')
    if (call.payload.kind === 'typing') {
      continue
    }
    if (onlyKeyPrefix && !deliveryKey.startsWith(onlyKeyPrefix)) {
      continue
    }
    await sendOutboundJob.handle(call.payload as never, { version: 1 })
    pumped++
  }
  return pumped
}

async function resume(approvalId: string, taskId: string): Promise<void> {
  await assistantResumeJob.handle({ taskId, approvalId }, { version: 1 })
}

/** A bare task + pending step fixture for direct service calls. */
async function makeTaskStep(userId: string): Promise<{ taskId: string; stepId: string }> {
  const conversations = await app.container.make(ConversationService)
  const conversation = await db.transaction((trx) => conversations.getOrProvisionMain(userId, trx))
  const runRepository = new RunRepository()
  return db.transaction(async (trx) => {
    const task = await runRepository.createTask({ userId, conversationId: conversation.id }, trx)
    const step = await runRepository.appendStep(
      {
        userId,
        taskId: task.id,
        kind: 'tool',
        toolName: 'send_email',
        sensitive: true,
        input: EMAIL_ARGS,
        status: 'pending',
        idempotencyKey: `turn:${task.id}:fixture`,
      },
      trx
    )
    return { taskId: task.id, stepId: step.id }
  })
}

test.group('Approval layer (K040)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('hash: canonical form ignores key order and undefined, any value change re-hashes', async ({
    assert,
  }) => {
    const a = canonicalPayloadHash({ to: 'x', body: 'y', nested: { b: 1, a: 2 } })
    const b = canonicalPayloadHash({ nested: { a: 2, b: 1 }, body: 'y', to: 'x', extra: undefined })
    const c = canonicalPayloadHash({ to: 'x', body: 'tampered', nested: { b: 1, a: 2 } })
    assert.isTrue(a.equals(b))
    assert.isFalse(a.equals(c))
    assert.lengthOf(a, 32)
  })

  test('AC1: sensitive call parks with display fields + hash; web approve executes exactly once after hash re-verification', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, sender, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['Sent it.'] })

    assert.lengthOf(executions, 0)
    const approval = await Approval.findOrFail(approvalId)
    assert.equal(approval.status, 'pending')
    assert.equal(approval.actionType, 'send_email')
    assert.equal(approval.recipient, 'a@example.test')
    assert.lengthOf(approval.payloadHash, 32)
    assert.isTrue(
      canonicalPayloadHash(EMAIL_ARGS).equals(Buffer.from(approval.payloadHash as Buffer))
    )
    const deliveries = await ApprovalDelivery.query().where('approval_id', approvalId)
    assert.lengthOf(deliveries, 2)
    assert.isTrue(deliveries.some((d) => d.channelIdentityId === null))
    assert.isTrue(deliveries.some((d) => d.channelIdentityId === identity.id))
    const messages = await assistantMessages(conversationId)
    assert.isTrue(
      messages.some(
        (m) =>
          typeof m.card === 'object' &&
          m.card !== null &&
          (m.card as Record<string, unknown>).type === 'approval' &&
          (m.card as Record<string, unknown>).id === approvalId
      ),
      'web card stub appended to the originating conversation'
    )

    // Pump the channel approval send: buttons carry the callback payloads.
    await pumpOutbound(enqueues, 'approval:')
    const sent = sender.calls.find((c) => c.method === 'sendText')
    assert.isDefined(sent)
    const approveButton = sent?.buttons?.find(
      (b) => b.callbackData === `approval:approve:${approvalId}`
    )
    assert.isDefined(approveButton)
    assert.isTrue(
      sent?.buttons?.some((b) => b.callbackData === `approval:reject:${approvalId}`) ?? false
    )

    const approvals = await app.container.make(ApprovalService)
    const decided = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'approve',
      { via: 'dashboard' }
    )
    assert.equal(decided.outcome, 'decided')

    await resume(approvalId, taskId)

    assert.lengthOf(executions, 1)
    assert.equal(executions[0].body, 'hello there')
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'succeeded')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'completed')
    // The model leg continued with the tool result.
    assert.lengthOf(gateway.inputs, 2)
    assert.include(JSON.stringify(gateway.inputs[1].messages), 'tool-result')
    assert.include(JSON.stringify(gateway.inputs[1].messages), 'done')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content === 'Sent it.'))
  })

  test('AC2: channel approve wins, closes sibling copies, and a second web decision is a no-op loser', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, sender, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['Done via channel.'] })
    await pumpOutbound(enqueues, 'approval:')

    await telegramInboundJob.handle(
      {
        userId: user.id,
        conversationId,
        channel: 'telegram',
        externalUserId: identity.externalId,
        externalChatId: identity.externalId,
        externalMessageId: '77',
        kind: 'callback',
        callbackData: `approval:approve:${approvalId}`,
        callbackId: 'cb-1',
      },
      { version: 1 }
    )

    const approval = await Approval.findOrFail(approvalId)
    assert.equal(approval.status, 'approved')
    assert.equal(approval.decidedVia, 'channel')
    assert.equal(approval.decidedChannelIdentityId, identity.id)
    assert.isTrue(
      sender.calls.some((c) => c.method === 'answerCallbackQuery' && c.text === 'Approved'),
      'callback answered'
    )

    // Sibling channel copy closed via edit without buttons, source noted.
    const closeEnqueue = enqueues.find(
      (c) =>
        c.jobName === 'channel.telegram.outbound' &&
        String(c.payload.deliveryKey ?? '').startsWith(`approval-close:${approvalId}`)
    )
    assert.isDefined(closeEnqueue)
    assert.isUndefined(closeEnqueue?.payload.buttons)
    assert.include(String(closeEnqueue?.payload.text), 'answered on this chat')

    // Second decision from the web: loser, nothing changes.
    const approvals = await app.container.make(ApprovalService)
    const second = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'reject',
      { via: 'dashboard' }
    )
    assert.equal(second.outcome, 'already_decided')
    assert.equal(second.status, 'approved')

    await resume(approvalId, taskId)
    assert.lengthOf(executions, 1)
  })

  test('AC1 tamper: payload mutated after display refuses execution and requires a fresh approval', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['Sent the new version.'] })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })

    const step = await TaskStep.findOrFail(stepId)
    step.input = { ...EMAIL_ARGS, body: 'tampered body' }
    await step.save()

    await resume(approvalId, taskId)
    assert.lengthOf(executions, 0)
    const refused = await TaskStep.findOrFail(stepId)
    assert.equal(refused.status, 'skipped')
    assert.equal((refused.output as Record<string, unknown>).approval, 'hash_mismatch')
    const fresh = await Approval.query().where('task_id', taskId).where('status', 'pending').first()
    assert.isDefined(fresh)
    assert.notEqual(fresh?.id as string, approvalId)
    assert.equal((fresh?.payload as Record<string, unknown>).body, 'tampered body')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'waiting_approval')

    await approvals.decide({ userId: user.id, via: 'dashboard' }, fresh?.id as string, 'approve', {
      via: 'dashboard',
    })
    await resume(fresh?.id as string, taskId)
    assert.lengthOf(executions, 1)
    assert.equal(executions[0].body, 'tampered body')
  })

  test('AC3 reject: never executes, step skipped, honest failure message, task failed', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'reject', {
      via: 'dashboard',
    })
    await resume(approvalId, taskId)

    assert.lengthOf(executions, 0)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'skipped')
    assert.equal((step.output as Record<string, unknown>).approval, 'rejected')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'failed')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes("didn't do that") ?? false))
  })

  test('AC3 edit: old approval superseded by a new row for the edited payload; step input replaced after hashing', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['Sent the edited version.'] })
    const approvals = await app.container.make(ApprovalService)
    const edited = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'edit',
      { via: 'dashboard', editedPayload: { ...EMAIL_ARGS, body: 'edited body' } }
    )
    assert.equal(edited.outcome, 'decided')
    assert.isDefined(edited.newApprovalId)
    const old = await Approval.findOrFail(approvalId)
    assert.equal(old.status, 'edited')
    const successor = await Approval.findOrFail(edited.newApprovalId as string)
    assert.equal(successor.status, 'pending')
    assert.equal((successor.payload as Record<string, unknown>).body, 'edited body')
    assert.isFalse(Buffer.from(successor.payloadHash).equals(Buffer.from(old.payloadHash)))
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'pending')
    assert.equal((step.input as Record<string, unknown>).body, 'edited body')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'waiting_approval')
    assert.lengthOf(executions, 0)

    await approvals.decide({ userId: user.id, via: 'dashboard' }, successor.id, 'approve', {
      via: 'dashboard',
    })
    await resume(successor.id, taskId)
    assert.lengthOf(executions, 1)
    assert.equal(executions[0].body, 'edited body')
  })

  test('AC3 withdraw: withdrawing an approved-but-not-executed approval prevents execution', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })
    const withdrawn = await approvals.withdraw({ userId: user.id, via: 'dashboard' }, approvalId)
    assert.equal(withdrawn.status, 'withdrawn')

    await resume(approvalId, taskId)
    assert.lengthOf(executions, 0)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'skipped')
    assert.equal((step.output as Record<string, unknown>).approval, 'withdrawn')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes('Withdrawn') ?? false))
  })

  test('AC3 expiry: the sweep flips overdue pending approvals and un-parks the task with a failure note', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    await Approval.query()
      .where('id', approvalId)
      .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() })

    await expireApprovalsJob.handle({}, { version: 1 })

    const approval = await Approval.findOrFail(approvalId)
    assert.equal(approval.status, 'expired')
    await resume(approvalId, taskId)
    assert.lengthOf(executions, 0)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'skipped')
    assert.equal((step.output as Record<string, unknown>).approval, 'expired')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'failed')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes('expired without an answer') ?? false))
  })

  test('AC4 standing within cap: auto-executes in-turn, stamps standing_approval_id, queues the post-action notice', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    gateway.legs.push({ chunks: ['Sent.'] })
    const { user, identity, conversationId } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)
    // K040-R11: the within-cap fixture is a CAPPED standing approval.
    const standing = await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      {
        actionType: 'send_email',
        counterparty: 'a@example.test',
        amountCapMinor: 100_000,
        currency: 'USD',
      }
    )

    gateway.legs.unshift({
      chunks: [],
      toolCalls: [
        {
          id: 'call-standing',
          name: 'send_email',
          args: { ...EMAIL_ARGS, amountMinor: 500, currency: 'USD' },
        },
      ],
    })
    const message = await appendUser(user.id, conversationId, 'email them')
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: message.id,
      identity,
    })

    assert.equal(outcome, 'completed')
    assert.lengthOf(executions, 1)
    const owned = await Approval.query()
      .where('user_id', user.id)
      .where('standing_approval_id', standing.id)
      .first()
    assert.isDefined(owned)
    assert.equal(owned?.status, 'approved')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(
      replies.some((m) => m.content?.includes('standing approval') ?? false),
      'post-action notice appended'
    )
    assert.isTrue(
      enqueues.some(
        (c) => c.jobName === 'channel.telegram.outbound' && c.payload.kind === 'notification'
      ),
      'post-action channel notice queued'
    )
  })

  test('AC4 standing over cap / out of window / expired falls back to asking', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('payment', (args) => executions.push(args)),
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)

    // Over the amount cap.
    await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      { actionType: 'payment', counterparty: 'vendor', amountCapMinor: 1000, currency: 'USD' }
    )
    const overCap = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'payment',
      toolArgs: { to: 'vendor', amountMinor: 5000, currency: 'USD' },
      callId: 'call-over-cap',
    })
    const overCapApproval = await Approval.findOrFail(overCap.approvalId)
    assert.equal(overCapApproval.status, 'pending')
    assert.lengthOf(executions, 0)

    // Outside the constraints window (a weekday that is not today).
    const otherUser = await makeChannelUser()
    // The window is read in the user's timezone (see makeChannelUser), so
    // "today" is too: a UTC weekday made this test fail near midnight.
    const today = DateTime.now().setZone('Europe/Berlin').weekday
    const otherWeekday = (today % 7) + 1
    await approvals.createStandingApproval(
      { userId: otherUser.user.id, via: 'dashboard' },
      {
        actionType: 'send_email',
        counterparty: 'a@example.test',
        constraints: { weekdays: [otherWeekday] },
      }
    )
    const outOfWindow = await parkSensitiveCall({
      gateway,
      identity: otherUser.identity,
      user: otherUser.user,
      conversationId: otherUser.conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
      callId: 'call-out-of-window',
    })
    const outOfWindowApproval = await Approval.findOrFail(outOfWindow.approvalId)
    assert.equal(outOfWindowApproval.status, 'pending')

    // An expired standing approval never matches either.
    await StandingApproval.create({
      userId: otherUser.user.id,
      actionType: 'send_email',
      counterparty: 'a@example.test',
      amountCapMinor: null,
      currency: null,
      constraints: { weekdays: [today] },
      expiresAt: DateTime.now().minus({ days: 1 }),
      revokedAt: null,
    })
    const expiredAsk = await approvals.requestApproval(
      { userId: otherUser.user.id, via: 'job' },
      {
        taskId: outOfWindow.taskId,
        stepId: outOfWindow.stepId,
        actionType: 'send_email',
        display: { to: 'a@example.test' },
        payload: EMAIL_ARGS,
      }
    )
    assert.equal(expiredAsk.outcome, 'pending')
    assert.lengthOf(executions, 0)
  })

  test('AC5: a password-sharing request is refused at request time and never executes', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('share_password', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    gateway.legs.push({
      chunks: [],
      toolCalls: [
        { id: 'call-pw', name: 'share_password', args: { to: 'a@example.test', body: 'hunter2' } },
      ],
    })
    const message = await appendUser(user.id, conversationId, 'share the password')
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: message.id,
      identity,
    })

    assert.equal(outcome, 'failed')
    assert.lengthOf(executions, 0)
    assert.lengthOf(await Approval.query().where('user_id', user.id), 0)
    const task = await Task.query().where('conversation_id', conversationId).firstOrFail()
    assert.equal(task.status, 'failed')
    const steps = await TaskStep.query().where('task_id', task.id)
    const toolStep = steps.find((s) => s.kind === 'tool')
    assert.equal(toolStep?.status, 'skipped')
    assert.equal((toolStep?.output as Record<string, unknown>).approval, 'refused')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes("can't share a password") ?? false))

    const approvals = await app.container.make(ApprovalService)
    await assert.rejects(
      () =>
        approvals.requestApproval(
          { userId: user.id, via: 'job' },
          {
            taskId: task.id,
            stepId: toolStep?.id as string,
            actionType: 'share_secret',
            display: {},
            payload: { to: 'x' },
          }
        ),
      PasswordSharingRefusedException
    )
  })

  test('APR-17/31: non-owner web decide 404s and a foreign channel callback is ignored', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, sender } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const other = await makeChannelUser()
    const { approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)

    await assert.rejects(
      () =>
        approvals.decide({ userId: other.user.id, via: 'dashboard' }, approvalId, 'approve', {
          via: 'dashboard',
        }),
      ApprovalNotFoundException
    )
    const pendingApproval = await Approval.findOrFail(approvalId)
    assert.equal(pendingApproval.status, 'pending')

    await telegramInboundJob.handle(
      {
        userId: other.user.id,
        conversationId: other.conversationId,
        channel: 'telegram',
        externalUserId: other.identity.externalId,
        externalChatId: other.identity.externalId,
        externalMessageId: '88',
        kind: 'callback',
        callbackData: `approval:approve:${approvalId}`,
        callbackId: 'cb-foreign',
      },
      { version: 1 }
    )
    const stillPending = await Approval.findOrFail(approvalId)
    assert.equal(stillPending.status, 'pending')
    assert.lengthOf(executions, 0)
    // K040-R10: even the ignored foreign press is answered best-effort.
    const answer = sender.calls.find(
      (c) => c.method === 'answerCallbackQuery' && c.callbackId === 'cb-foreign'
    )
    assert.isDefined(answer)
    assert.include(String(answer?.text), "isn't available")
  })

  test('fence (K039-Q2): resume on a fenced-out task skips the parked step and executes nothing', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['fresh answer'] })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })

    // A newer user message mints a fresh task (fences the parked one).
    const second = await appendUser(user.id, conversationId, 'actually never mind')
    const runService = await app.container.make(AssistantRunService)
    assert.equal(
      await runService.runTurn({
        userId: user.id,
        conversationId,
        triggerMessageId: second.id,
        identity,
      }),
      'completed'
    )

    const shown: AssistantExpressionUpdate[] = []
    const live = Object.create(await app.container.make(LiveUpdates)) as LiveUpdates
    live.assistantExpression = (_userId, update) => shown.push(update)
    app.container.swap(LiveUpdates, () => live)
    cleanup(() => app.container.restore(LiveUpdates))

    await resume(approvalId, taskId)
    // ACC-36: nothing would end the thinking of a turn that is over.
    assert.deepEqual(shown, [])
    assert.lengthOf(executions, 0)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'skipped')
    assert.equal((step.output as Record<string, unknown>).approval, 'stale_fenced')
  })

  test('R1: a throwing approved tool stops the turn — waiting_input, step unknown, no further legs, user noticed', async ({
    assert,
    cleanup,
  }) => {
    let attempts = 0
    const throwingTool: AssistantTool = {
      ...sensitiveTool('send_email', () => {}),
      async execute() {
        attempts++
        throw new Error('provider exploded')
      },
    }
    const { gateway, enqueues } = await setupApprovals(cleanup, [throwingTool])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['should never be asked'] })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })
    await resume(approvalId, taskId)

    assert.equal(attempts, 1)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'unknown')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'waiting_input')
    assert.lengthOf(gateway.inputs, 1)
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes("couldn't confirm") ?? false))
    assert.isTrue(
      enqueues.some(
        (c) =>
          c.jobName === 'channel.telegram.outbound' &&
          !String(c.payload.deliveryKey ?? '').startsWith('approval:') &&
          String(c.payload.text ?? '').includes("couldn't confirm")
      ),
      'unknown-outcome notice queued to the user'
    )
  })

  test('R1+R5 in-turn standing: a throwing standing execution stops in waiting_input and queues NO standing notice', async ({
    assert,
    cleanup,
  }) => {
    let attempts = 0
    const throwingTool: AssistantTool = {
      ...sensitiveTool('send_email', () => {}),
      async execute() {
        attempts++
        throw new Error('provider exploded')
      },
    }
    const { gateway, enqueues } = await setupApprovals(cleanup, [throwingTool])
    gateway.legs.push({ chunks: ['should never be asked'] })
    const { user, identity, conversationId } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)
    await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      { actionType: 'send_email', counterparty: 'a@example.test' }
    )
    gateway.legs.unshift({
      chunks: [],
      toolCalls: [{ id: 'call-standing-boom', name: 'send_email', args: EMAIL_ARGS }],
    })
    const message = await appendUser(user.id, conversationId, 'email them')
    const runService = await app.container.make(AssistantRunService)
    const outcome = await runService.runTurn({
      userId: user.id,
      conversationId,
      triggerMessageId: message.id,
      identity,
    })

    assert.equal(outcome, 'waiting_input')
    assert.equal(attempts, 1)
    assert.lengthOf(gateway.inputs, 1)
    const task = await Task.query().where('conversation_id', conversationId).firstOrFail()
    assert.equal(task.status, 'waiting_input')
    const steps = await TaskStep.query().where('task_id', task.id)
    assert.equal(steps.find((s) => s.kind === 'tool')?.status, 'unknown')
    const replies = await assistantMessages(conversationId)
    assert.isFalse(replies.some((m) => m.content?.includes('standing approval') ?? false))
    assert.isFalse(
      enqueues.some(
        (c) => c.jobName === 'channel.telegram.outbound' && c.payload.kind === 'notification'
      ),
      'no standing notice on the failure path'
    )
  })

  test('R2: a step left executing on resume re-entry becomes unknown + waiting_input, never re-executed', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })
    const crashed = await TaskStep.findOrFail(stepId)
    crashed.status = 'executing'
    await crashed.save()

    await resume(approvalId, taskId)

    assert.lengthOf(executions, 0)
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'unknown')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'waiting_input')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes("couldn't confirm") ?? false))
  })

  test('R2: a step already succeeded on resume re-entry continues the loop from the recorded output', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['Recovered reply.'] })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })
    const recorded = await TaskStep.findOrFail(stepId)
    recorded.status = 'succeeded'
    recorded.output = { done: true }
    await recorded.save()

    await resume(approvalId, taskId)

    assert.lengthOf(executions, 0)
    assert.lengthOf(gateway.inputs, 2)
    assert.include(JSON.stringify(gateway.inputs[1].messages), 'tool-result')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'completed')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content === 'Recovered reply.'))
  })

  test('R4: a withdrawal committed between the resume read and the execution claim prevents execution', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, stepId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })

    // Interleave: the resume's locked-entry read returns the approved
    // snapshot, then the withdrawal commits before the claim tx runs.
    const original = approvals.findApprovalById.bind(approvals)
    let reads = 0
    approvals.findApprovalById = async (id: string) => {
      reads++
      const snapshot = await original(id)
      if (reads === 2 && snapshot?.status === 'approved') {
        await approvals.withdraw({ userId: snapshot.userId, via: 'dashboard' }, id)
      }
      return snapshot
    }
    app.container.swap(ApprovalService, () => approvals)
    cleanup(() => app.container.restore(ApprovalService))

    const runService = await app.container.make(AssistantRunService)
    await runService.resumeParkedTurn({ taskId, approvalId })

    assert.lengthOf(executions, 0)
    const approval = await Approval.findOrFail(approvalId)
    assert.equal(approval.status, 'withdrawn')
    const step = await TaskStep.findOrFail(stepId)
    assert.equal(step.status, 'skipped')
    assert.equal((step.output as Record<string, unknown>).approval, 'withdrawn')
    const task = await Task.findOrFail(taskId)
    assert.equal(task.status, 'failed')
    const replies = await assistantMessages(conversationId)
    assert.isTrue(replies.some((m) => m.content?.includes('Withdrawn') ?? false))
  })

  test('R6: a decision after expires_at (pre-sweep) returns already_expired and enqueues no resume', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    await Approval.query()
      .where('id', approvalId)
      .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() })

    const approvals = await app.container.make(ApprovalService)
    const result = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'approve',
      { via: 'dashboard' }
    )
    assert.equal(result.outcome, 'already_expired')
    assert.equal(
      enqueues.filter(
        (c) => c.jobName === 'assistant.turn.resume' && c.payload.approvalId === approvalId
      ).length,
      0
    )
    assert.lengthOf(executions, 0)
    const approval = await Approval.findOrFail(approvalId)
    assert.equal(approval.status, 'pending')
    void taskId

    // The sweep still owns the row and flips it.
    await expireApprovalsJob.handle({}, { version: 1 })
    const swept = await Approval.findOrFail(approvalId)
    assert.equal(swept.status, 'expired')
  })

  test('R11: concurrent decides — exactly one wins, exactly one resume enqueued, execution matches the winner', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    gateway.legs.push({ chunks: ['after decide'] })
    const approvals = await app.container.make(ApprovalService)
    const [a, b] = await Promise.all([
      approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
        via: 'dashboard',
      }),
      approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'reject', {
        via: 'dashboard',
      }),
    ])
    const outcomes = [a.outcome, b.outcome].sort()
    assert.deepEqual(outcomes, ['already_decided', 'decided'])
    assert.equal(
      enqueues.filter(
        (c) => c.jobName === 'assistant.turn.resume' && c.payload.approvalId === approvalId
      ).length,
      1
    )
    const approval = await Approval.findOrFail(approvalId)
    await resume(approvalId, taskId)
    assert.equal(executions.length, approval.status === 'approved' ? 1 : 0)
  })

  test('R3: edit derives the successor display from the edited payload (recipient, amount, currency, reversible)', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupApprovals(cleanup, [sensitiveTool('send_email', () => {})])
    const { user, identity, conversationId } = await makeChannelUser()
    const { approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: { ...EMAIL_ARGS, amountMinor: 1000, currency: 'USD' },
    })
    const approvals = await app.container.make(ApprovalService)
    const editedPayload = {
      ...EMAIL_ARGS,
      to: 'b@example.test',
      body: 'v2',
      amountMinor: 2500,
      currency: 'EUR',
      reversible: true,
    }
    const edited = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'edit',
      { via: 'dashboard', editedPayload }
    )
    const successor = await Approval.findOrFail(edited.newApprovalId as string)
    assert.equal(successor.recipient, 'b@example.test')
    assert.equal(successor.amountMinor, '2500')
    assert.equal(successor.currency, 'EUR')
    assert.equal(successor.reversible, true)
    assert.isTrue(canonicalPayloadHash(editedPayload).equals(Buffer.from(successor.payloadHash)))
    const data = new ApprovalTransformer(successor).toObject()
    assert.equal(data.recipient, 'b@example.test')
    assert.equal(data.amountMinor, 2500)
    assert.equal(data.currency, 'EUR')
    assert.equal(data.reversible, true)
  })

  test('R7+R8: counterparty always required; action types normalized once (Payment rejected, SEND_EMAIL matches)', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupApprovals(cleanup, [sensitiveTool('send_email', () => {})])
    void gateway
    const { user } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)

    let reason: string | null = null
    try {
      await approvals.createStandingApproval(
        { userId: user.id, via: 'dashboard' },
        { actionType: 'Payment', counterparty: 'vendor' }
      )
    } catch (error) {
      if (error instanceof StandingApprovalValidationException) {
        reason = error.reason
      }
    }
    assert.equal(reason, 'payment_cap_required')

    reason = null
    try {
      await approvals.createStandingApproval(
        { userId: user.id, via: 'dashboard' },
        { actionType: 'send_email' }
      )
    } catch (error) {
      if (error instanceof StandingApprovalValidationException) {
        reason = error.reason
      }
    }
    assert.equal(reason, 'counterparty_required')

    const standing = await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      { actionType: 'SEND_EMAIL', counterparty: 'a@example.test' }
    )
    assert.equal(standing.actionType, 'send_email')
    const fixture = await makeTaskStep(user.id)
    const requested = await approvals.requestApproval(
      { userId: user.id, via: 'job' },
      {
        taskId: fixture.taskId,
        stepId: fixture.stepId,
        actionType: 'send_email',
        display: { to: 'a@example.test' },
        payload: EMAIL_ARGS,
      }
    )
    assert.equal(requested.outcome, 'approved')
    assert.equal(requested.approval.actionType, 'send_email')
  })

  test('R11: overnight hours window (22:00–02:00 UTC) matches 23:00 and 01:00, rejects 12:00', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupApprovals(cleanup, [sensitiveTool('send_email', () => {})])
    void gateway
    const { user } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)
    let nowMs = Date.UTC(2026, 0, 5, 23, 0)
    const restore = approvals.setClockForTesting(() => nowMs)
    cleanup(restore)

    await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      {
        actionType: 'send_email',
        counterparty: 'a@example.test',
        constraints: { hoursStart: '22:00', hoursEnd: '02:00', timezone: 'UTC' },
        expiresAt: DateTime.fromJSDate(new Date(Date.UTC(2026, 0, 20))),
      }
    )
    const fixture = await makeTaskStep(user.id)
    const requestAt = (ms: number) => {
      nowMs = ms
      return approvals.requestApproval(
        { userId: user.id, via: 'job' },
        {
          taskId: fixture.taskId,
          stepId: fixture.stepId,
          actionType: 'send_email',
          display: { to: 'a@example.test' },
          payload: EMAIL_ARGS,
        }
      )
    }

    const at23 = await requestAt(Date.UTC(2026, 0, 5, 23, 0))
    const at01 = await requestAt(Date.UTC(2026, 0, 6, 1, 0))
    const at12 = await requestAt(Date.UTC(2026, 0, 6, 12, 0))
    assert.equal(at23.outcome, 'approved')
    assert.equal(at01.outcome, 'approved')
    assert.equal(at12.outcome, 'pending')
  })

  test('R11: currency mismatch against the cap falls back to asking', async ({
    assert,
    cleanup,
  }) => {
    const { gateway } = await setupApprovals(cleanup, [sensitiveTool('send_email', () => {})])
    void gateway
    const { user } = await makeChannelUser()
    const approvals = await app.container.make(ApprovalService)
    await approvals.createStandingApproval(
      { userId: user.id, via: 'dashboard' },
      {
        actionType: 'send_email',
        counterparty: 'vendor',
        amountCapMinor: 100_000,
        currency: 'USD',
      }
    )
    const fixture = await makeTaskStep(user.id)
    const eur = await approvals.requestApproval(
      { userId: user.id, via: 'job' },
      {
        taskId: fixture.taskId,
        stepId: fixture.stepId,
        actionType: 'send_email',
        display: { to: 'vendor', amountMinor: 100, currency: 'EUR' },
        payload: { to: 'vendor', amountMinor: 100, currency: 'EUR' },
      }
    )
    assert.equal(eur.outcome, 'pending')
    const usd = await approvals.requestApproval(
      { userId: user.id, via: 'job' },
      {
        taskId: fixture.taskId,
        stepId: fixture.stepId,
        actionType: 'send_email',
        display: { to: 'vendor', amountMinor: 100, currency: 'USD' },
        payload: { to: 'vendor', amountMinor: 100, currency: 'USD' },
      }
    )
    assert.equal(usd.outcome, 'approved')
  })

  test('R9: a copy dispatched after the decision lands button-less with the decided note; delivery row records the external id', async ({
    assert,
    cleanup,
  }) => {
    const { gateway, sender, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', () => {}),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    const approvals = await app.container.make(ApprovalService)
    await approvals.decide({ userId: user.id, via: 'dashboard' }, approvalId, 'approve', {
      via: 'dashboard',
    })

    // The worker only dispatches NOW — after the decision landed.
    await pumpOutbound(enqueues, 'approval:')
    const sent = sender.calls.find((c) => c.method === 'sendText')
    assert.isDefined(sent)
    assert.isTrue(
      sent?.buttons === undefined || sent.buttons.length === 0,
      'late-landing copy carries no buttons'
    )
    assert.include(String(sent?.text), 'Approved')
    assert.include(String(sent?.text), 'approved on the website')

    const delivery = await ApprovalDelivery.query()
      .where('approval_id', approvalId)
      .where('channel_identity_id', identity.id)
      .first()
    assert.isDefined(delivery)
    assert.equal(delivery?.externalMessageId, sent?.externalMessageId)
  })

  test('R10: an unparseable callback is still answered best-effort', async ({
    assert,
    cleanup,
  }) => {
    const { sender } = await setupApprovals(cleanup, [sensitiveTool('send_email', () => {})])
    const { user, identity, conversationId } = await makeChannelUser()
    await telegramInboundJob.handle(
      {
        userId: user.id,
        conversationId,
        channel: 'telegram',
        externalUserId: identity.externalId,
        externalChatId: identity.externalId,
        externalMessageId: '99',
        kind: 'callback',
        callbackData: 'nonsense-payload',
        callbackId: 'cb-junk',
      },
      { version: 1 }
    )
    const answer = sender.calls.find((c) => c.method === 'answerCallbackQuery')
    assert.isDefined(answer)
    assert.equal(answer?.callbackId, 'cb-junk')
    assert.include(String(answer?.text), "isn't available")
  })

  test('K044-R9: approval-resume completion enqueues memory extraction once', async ({
    assert,
    cleanup,
  }) => {
    const executions: Array<Record<string, unknown>> = []
    const { gateway, enqueues } = await setupApprovals(cleanup, [
      sensitiveTool('send_email', (args) => executions.push(args)),
    ])
    const { user, identity, conversationId } = await makeChannelUser()
    const { taskId, approvalId } = await parkSensitiveCall({
      gateway,
      identity,
      user,
      conversationId,
      toolName: 'send_email',
      toolArgs: EMAIL_ARGS,
    })
    assert.lengthOf(
      enqueues.filter((call) => call.jobName === 'memory.extract_from_turn'),
      0,
      'no extraction while parked'
    )

    gateway.legs.push({ chunks: ['Sent it.'] })
    const approvals = await app.container.make(ApprovalService)
    const decided = await approvals.decide(
      { userId: user.id, via: 'dashboard' },
      approvalId,
      'approve',
      { via: 'dashboard' }
    )
    assert.equal(decided.outcome, 'decided')
    await resume(approvalId, taskId)
    assert.lengthOf(executions, 1)

    const calls = enqueues.filter((call) => call.jobName === 'memory.extract_from_turn')
    assert.lengthOf(calls, 1)
    assert.equal(calls[0].options.jobId, `memory-extract-${taskId}`)
    assert.equal(calls[0].payload.runId, taskId)
    assert.isTrue(Array.isArray(calls[0].payload.userMessageIds))
    assert.isString(calls[0].payload.assistantMessageId)
  })
})
