import { inject } from '@adonisjs/core'
import i18nManager from '@adonisjs/i18n/services/main'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import { DeviceCommandTransport } from '#contracts/device_command_transport'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import { LiveUpdates } from '#contracts/live_updates'
import type {
  DeviceCommand,
  DeviceCommandResult,
  DeviceSessionKind,
  ScreenControlEndReason,
} from '#contracts/screen_control'
import DeviceCommandNotFoundException from '#exceptions/screen_control/device_command_not_found_exception'
import ScreenControlSessionNotFoundException from '#exceptions/screen_control/screen_control_session_not_found_exception'
import type ScreenControlSession from '#models/screen_control_session'
import ScreenControlSessionRepository from '#repositories/screen_control/screen_control_session_repository'
import DeviceService from '#services/account/device_service'
import UserRecipientService from '#services/account/user_recipient_service'
import ApprovalService from '#services/approvals/approval_service'
import ActivityService from '#services/activity/activity_service'
import type { Actor } from '#services/actor'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import type { MessageWork } from '#contracts/message_work'
import { sessionWork } from '#services/screen_control/session_work'
import ConversationService from '#services/conversations/conversation_service'
import OutboxService from '#services/queue/outbox_service'
import ScreenControlSettingsService from '#services/settings/screen_control_settings_service'

export const SCREEN_CONTROL_SESSION_JOB_NAME = 'screen_control.session'

/** The activity log and the texts of each kind of session. */
const NAMES = {
  screen: { action: 'screen_control', texts: 'screenControl', plan: 'screen_control' },
  work: { action: 'computer_work', texts: 'computerWork', plan: 'computer_work' },
} as const satisfies Record<DeviceSessionKind, object>

/** The live event's area: the app reads its session again. */
const LIVE_AREA = 'screen_control'

export interface StartScreenControlInput {
  deviceId: string
  goal: string
  conversationId: string
  kind?: DeviceSessionKind
  /** Where a work session works. Null: the app makes a new folder (WRK-03). */
  folder?: string | null
}

export interface ScreenControlSessionView {
  id: string
  kind: DeviceSessionKind
  folder: string | null
  status: ScreenControlSession['status']
  goal: string
  startedAt: DateTime
  expiresAt: DateTime
}

/**
 * The life of a screen control session (P026, T306 DC-10, DC-13): start,
 * pause, resume and end, and what the device may read and answer meanwhile.
 */
@inject()
export default class ScreenControlSessionService {
  constructor(
    private sessions: ScreenControlSessionRepository,
    private devices: DeviceService,
    private presence: DevicePresenceStore,
    private commands: DeviceCommandTransport,
    private settings: ScreenControlSettingsService,
    private conversations: ConversationService,
    private outbound: OutboundDeliveryService,
    private outbox: OutboxService,
    private activity: ActivityService,
    private recipients: UserRecipientService,
    private approvals: ApprovalService,
    private live: LiveUpdates
  ) {}

  /**
   * Starts an approved session; its job does the work. Null when the device
   * already has one.
   */
  async start(
    actor: Actor,
    { deviceId, goal, conversationId, kind = 'screen', folder = null }: StartScreenControlInput
  ): Promise<ScreenControlSession | null> {
    if (await this.sessions.findActiveForDevice(actor.userId, deviceId)) {
      return null
    }
    const { maxMinutes } = await (kind === 'work'
      ? this.settings.getWorkLimits()
      : this.settings.getLimits())
    const startedAt = DateTime.now()

    return db.transaction(async (trx) => {
      const task = await this.conversations.createPlannedTask(
        {
          userId: actor.userId,
          conversationId,
          title: goal,
          status: 'running',
          plan: { source: NAMES[kind].plan },
        },
        [],
        trx
      )
      // The unique index settles two starts at once.
      const session = await this.sessions.create(
        {
          userId: actor.userId,
          taskId: task.id,
          deviceId,
          kind,
          folder,
          startedAt,
          expiresAt: startedAt.plus({ minutes: maxMinutes }),
        },
        trx
      )
      await this.activity.append(
        actor,
        {
          action: `${NAMES[kind].action}.started`,
          decisionSource: 'user',
          result: 'success',
          params: {
            deviceId,
            device: await this.deviceLabel(session),
            goal,
            ...(folder ? { folder } : {}),
          },
          taskId: task.id,
        },
        trx
      )
      await this.outbox.add(
        actor.userId,
        SCREEN_CONTROL_SESSION_JOB_NAME,
        { sessionId: session.id },
        trx,
        { jobId: `screen-control-${session.id}` }
      )
      trx.after('commit', () => this.live.accountChanged(actor.userId, LIVE_AREA))
      return session
    })
  }

  /** The session as it is now, or null when it is over. Ends it first when it has to end. */
  async current(sessionId: string): Promise<ScreenControlSession | null> {
    const session = await this.sessions.findById(sessionId)
    if (!session || session.status === 'ended') {
      return null
    }
    const reason = await this.reasonToEnd(session)
    if (reason) {
      await this.end(session, reason)
      return null
    }
    return session
  }

  private async reasonToEnd(session: ScreenControlSession): Promise<ScreenControlEndReason | null> {
    if (session.expiresAt <= DateTime.now()) {
      return 'time_limit'
    }
    const devices = await this.devices.listActiveForUser(session.userId)
    const device = devices.find(({ id }) => id === session.deviceId)
    const isOn = session.kind === 'work' ? device?.workEnabledAt : device?.screenControlEnabledAt
    if (!isOn) {
      return 'device_unavailable'
    }
    const online = await this.presence.onlineAmong([session.deviceId])
    return online.has(session.deviceId) ? null : 'device_offline'
  }

  /** Ends the session once and tells the conversation that asked for it. */
  async end(
    session: ScreenControlSession,
    reason: ScreenControlEndReason,
    summary = ''
  ): Promise<void> {
    const now = DateTime.now()
    const device = await this.deviceLabel(session)
    await db.transaction(async (trx) => {
      if (!(await this.sessions.end(session.id, reason, now, trx))) {
        return
      }
      const status =
        reason === 'completed' ? 'completed' : reason === 'stopped' ? 'cancelled' : 'failed'
      await this.conversations.transitionTaskStatus(
        session.userId,
        session.taskId,
        ['running'],
        status,
        { finishedAt: now },
        trx
      )
      const steps = await this.conversations.findStepsForTask(session.userId, session.taskId, trx)
      const work = sessionWork(session, steps, now, reason)
      await this.tell(session, `ended.${reason}`, { device, summary }, trx, work)
      await this.conversations.forgetStepNotes(session.userId, session.taskId, trx)
      await this.activity.append(
        { userId: session.userId, via: 'job' },
        {
          action: `${NAMES[session.kind].action}.ended`,
          decisionSource: reason === 'stopped' ? 'user' : 'automatic',
          result: reason === 'completed' || reason === 'stopped' ? 'success' : 'failed',
          params: {
            deviceId: session.deviceId,
            device,
            reason,
            seconds: Math.round(now.diff(session.startedAt).as('seconds')),
            ...(await this.countSteps(session, trx)),
          },
          taskId: session.taskId,
        },
        trx
      )
      trx.after('commit', () => this.live.accountChanged(session.userId, LIVE_AREA))
    })
    await this.broadcastWork(session, null)
    // A step nobody answered: its buttons would do nothing now.
    await this.approvals.expireForTask(session.userId, session.taskId)
  }

  /** False when it no longer runs: the step is not asked about. */
  async waitForApproval(session: ScreenControlSession): Promise<boolean> {
    return this.move(session, 'running', 'waiting_approval')
  }

  async continueAfterApproval(session: ScreenControlSession): Promise<boolean> {
    return this.move(session, 'waiting_approval', 'running')
  }

  private async move(
    session: ScreenControlSession,
    from: 'running' | 'waiting_approval',
    to: 'running' | 'waiting_approval'
  ): Promise<boolean> {
    const moved = await this.sessions.changeStatus(session.id, [from], to)
    if (moved) {
      this.live.accountChanged(session.userId, LIVE_AREA)
    }
    return moved
  }

  /** Stops until the user has done something only they may do (SCN-23). */
  async waitForUser(session: ScreenControlSession, message: string): Promise<void> {
    if (await this.sessions.changeStatus(session.id, ['running'], 'paused')) {
      const device = await this.deviceLabel(session)
      await db.transaction((trx) =>
        this.tell(session, 'needUser', { device, summary: message }, trx)
      )
      this.live.accountChanged(session.userId, LIVE_AREA)
    }
  }

  /** Shows the steps so far in the chat that asked (RT-10). */
  async showWork(session: ScreenControlSession): Promise<void> {
    const steps = await this.conversations.findStepsForTask(session.userId, session.taskId)
    const work = sessionWork(session, steps, DateTime.now(), null)
    if (work) {
      await this.broadcastWork(session, work)
    }
  }

  private async broadcastWork(
    { userId, taskId, kind }: ScreenControlSession,
    work: MessageWork | null
  ): Promise<void> {
    const task = await this.conversations.findTaskForUser(userId, taskId)
    if (task) {
      const source = kind === 'work' ? 'work' : 'screen'
      this.live.conversationWork(userId, task.conversationId, { source, work })
    }
  }

  /** Counts a step before it is taken; false when it may not be taken. */
  countStep(sessionId: string, expected: number): Promise<boolean> {
    return this.sessions.countStep(sessionId, expected)
  }

  /** What the user asked for, which the session keeps as its task's title. */
  async goal(session: ScreenControlSession): Promise<string> {
    const task = await this.conversations.findTaskForUser(session.userId, session.taskId)
    return task?.title ?? ''
  }

  /** The device's system and desktop, to know its shortcuts and menus. */
  async system(session: ScreenControlSession): Promise<string> {
    const devices = await this.devices.listActiveForUser(session.userId)
    const system = devices.find(({ id }) => id === session.deviceId)?.systemInfo
    return [system?.os, system?.version, system?.desktop, system?.displayServer]
      .filter(Boolean)
      .join(', ')
  }

  /** Ends whatever runs for the user, from the chat. Returns how many did. */
  async stopAll(userId: string): Promise<number> {
    const active = await this.sessions.findActiveForUser(userId)
    for (const session of active) {
      await this.end(session, 'stopped')
    }
    return active.length
  }

  /** Ends the sessions whose time is over and whose job is gone. */
  async sweep(): Promise<void> {
    for (const session of await this.sessions.findExpired(DateTime.now())) {
      await this.end(session, 'time_limit')
    }
  }

  // -- the device ------------------------------------------------------------

  async forDevice(userId: string, deviceId: string): Promise<ScreenControlSessionView | null> {
    const session = await this.sessions.findActiveForDevice(userId, deviceId)
    return session
      ? {
          id: session.id,
          kind: session.kind,
          folder: session.folder,
          status: session.status,
          goal: await this.goal(session),
          startedAt: session.startedAt,
          expiresAt: session.expiresAt,
        }
      : null
  }

  async pause(userId: string, deviceId: string, sessionId: string): Promise<void> {
    const session = await this.ofDevice(userId, deviceId, sessionId)
    if (await this.sessions.changeStatus(session.id, ['running'], 'paused')) {
      this.live.accountChanged(userId, LIVE_AREA)
    }
  }

  async resume(userId: string, deviceId: string, sessionId: string): Promise<void> {
    const session = await this.ofDevice(userId, deviceId, sessionId)
    if (await this.sessions.changeStatus(session.id, ['paused'], 'running')) {
      this.live.accountChanged(userId, LIVE_AREA)
    }
  }

  async stop(userId: string, deviceId: string, sessionId: string): Promise<void> {
    await this.end(await this.ofDevice(userId, deviceId, sessionId), 'stopped')
  }

  /** Gives the device its command, once, and only while the session runs. */
  async takeCommand(userId: string, deviceId: string, commandId: string): Promise<DeviceCommand> {
    const session = await this.sessions.findActiveForDevice(userId, deviceId)
    if (session?.status === 'running' && session.expiresAt > DateTime.now()) {
      const command = await this.commands.take(deviceId, commandId)
      if (command?.sessionId === session.id) {
        return command
      }
    }
    throw new DeviceCommandNotFoundException()
  }

  async answerCommand(
    userId: string,
    deviceId: string,
    commandId: string,
    result: DeviceCommandResult
  ): Promise<void> {
    const session = await this.sessions.findActiveForDevice(userId, deviceId)
    if (!session || !(await this.commands.answer(deviceId, commandId, result))) {
      throw new DeviceCommandNotFoundException()
    }
  }

  private async ofDevice(
    userId: string,
    deviceId: string,
    sessionId: string
  ): Promise<ScreenControlSession> {
    const session = await this.sessions.findActiveForDevice(userId, deviceId)
    if (session?.id !== sessionId) {
      throw new ScreenControlSessionNotFoundException()
    }
    return session
  }

  // -- helpers ---------------------------------------------------------------

  /**
   * Writes to the conversation that asked, and to its channel. It is the
   * assistant's own message: `summary` comes from a model that read the
   * screen, so it must never enter a later prompt as a system message (APR-30).
   */
  private async tell(
    session: ScreenControlSession,
    key: string,
    params: { device: string; summary: string },
    trx: TransactionClientContract,
    work: MessageWork | null = null
  ): Promise<void> {
    const { userId, taskId } = session
    const task = await this.conversations.findTaskForUser(userId, taskId, trx)
    if (!task) {
      return
    }
    const conversation = await this.conversations.getConversationForUser(
      userId,
      task.conversationId,
      trx
    )
    const identity = conversation.channelIdentityId
      ? await this.outbound.findOutboundIdentityById(userId, conversation.channelIdentityId)
      : null
    const recipient = await this.recipients.findRecipientById(userId)
    const text = i18nManager
      .locale(recipient?.locale ?? 'en')
      .t(`common.assistant.${NAMES[session.kind].texts}.${key}`, params)
      .trim()

    const message = await this.conversations.appendMessage(
      { userId, via: 'job' },
      {
        conversationId: conversation.id,
        role: 'assistant',
        inputType: 'text',
        content: text,
        channel: identity?.channel ?? null,
        work,
      },
      trx
    )
    if (identity) {
      await this.outbound.send(identity, text, { kind: 'reply', sourceMessage: message, trx })
    }
  }

  /** How many of each step the session took: `screenshot 1, click 4` (SCN-31), and who helped (WRK-31). */
  private async countSteps(
    session: ScreenControlSession,
    trx: TransactionClientContract
  ): Promise<{ steps: string; workers?: string }> {
    const steps = await this.conversations.findStepsForTask(session.userId, session.taskId, trx)
    const counts: Record<string, number> = {}
    const workers = new Set<string>()
    for (const { input } of steps) {
      const { type, what } = (input ?? {}) as { type?: unknown; what?: unknown }
      if (typeof type === 'string') {
        counts[type] = (counts[type] ?? 0) + 1
      }
      if (type === 'start_worker' && typeof what === 'string') {
        workers.add(what.split(':')[0])
      }
    }
    return {
      steps: Object.entries(counts)
        .map(([type, count]) => `${type} ${count}`)
        .join(', '),
      ...(workers.size > 0 ? { workers: [...workers].join(', ') } : {}),
    }
  }

  async deviceLabel({ userId, deviceId }: ScreenControlSession): Promise<string> {
    const devices = await this.devices.listActiveForUser(userId)
    return devices.find((device) => device.id === deviceId)?.deviceLabel ?? ''
  }
}
