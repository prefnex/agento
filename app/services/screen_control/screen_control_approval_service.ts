import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import i18nManager from '@adonisjs/i18n/services/main'
import type { DeviceAction, WorkAction } from '#contracts/screen_control'
import type ScreenControlSession from '#models/screen_control_session'
import UserRecipientService from '#services/account/user_recipient_service'
import ApprovalService from '#services/approvals/approval_service'
import ConversationService from '#services/conversations/conversation_service'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'

export const SCREEN_CONTROL_STEP_ACTION_TYPE = 'screen_control_step'

export interface StepApproval {
  readonly approvalId: string
  readonly stepId: string
}

/** The user's approval of one step inside a session (P026 SCN-20, T306 DC-31). */
@inject()
export default class ScreenControlApprovalService {
  constructor(
    private sessions: ScreenControlSessionService,
    private approvals: ApprovalService,
    private conversations: ConversationService,
    private recipients: UserRecipientService
  ) {}

  /**
   * Stops the session and asks. Null when it no longer runs. `target` is what
   * the check saw there, or null when it could not say.
   */
  async ask(
    session: ScreenControlSession,
    action: DeviceAction,
    target: string | null
  ): Promise<StepApproval | null> {
    const locale = await this.localeOf(session.userId)
    return this.request(session, action.type, describe(locale, action, target))
  }

  /** The user reads the command itself, not a model's words about it (T307 CW-21). */
  async askForWork(
    session: ScreenControlSession,
    type: WorkAction['type'],
    what: string
  ): Promise<StepApproval | null> {
    const i18n = i18nManager.locale(await this.localeOf(session.userId))
    return this.request(
      session,
      type,
      i18n.t(`common.assistant.computerWork.steps.${type}`, { what })
    )
  }

  private async request(
    session: ScreenControlSession,
    type: string,
    step: string
  ): Promise<StepApproval | null> {
    if (!(await this.sessions.waitForApproval(session))) {
      return null
    }
    const { userId, taskId } = session
    const device = await this.sessions.deviceLabel(session)
    const recorded = await this.conversations.appendTaskStep({
      userId,
      taskId,
      kind: 'tool',
      status: 'pending',
      input: { type: 'approval', for: type },
    })
    const { approvalId } = await this.approvals.requestApproval(
      { userId, via: 'job' },
      {
        taskId,
        stepId: recorded.id,
        actionType: SCREEN_CONTROL_STEP_ACTION_TYPE,
        display: { where: device, whatParams: { step }, reversible: false },
        payload: { step, device },
        bypassStanding: true,
      }
    )
    return { approvalId, stepId: recorded.id }
  }

  async isApproved({ approvalId }: StepApproval): Promise<boolean> {
    const approval = await this.approvals.findApprovalById(approvalId)
    return approval?.status === 'approved'
  }

  /** The answer, once there is one. The session goes on with it, whatever it is. */
  async answer(
    session: ScreenControlSession,
    asked: StepApproval
  ): Promise<'approved' | 'refused' | null> {
    const approval = await this.approvals.findApprovalById(asked.approvalId)
    if (approval?.status === 'pending') {
      return null
    }
    const isApproved = approval?.status === 'approved'
    await this.conversations.updateStep(session.userId, asked.stepId, {
      status: isApproved ? 'succeeded' : 'skipped',
    })
    await this.sessions.continueAfterApproval(session)
    return isApproved ? 'approved' : 'refused'
  }

  /** A worker died while it waited: the step it asked about is gone with it. */
  async abandon(session: ScreenControlSession): Promise<void> {
    await this.approvals.expireForTask(session.userId, session.taskId)
    await this.sessions.continueAfterApproval(session)
  }

  /** Tells the user to do a step the assistant never may (SCN-23). */
  async leaveToUser(session: ScreenControlSession, target: string | null): Promise<void> {
    const locale = await this.localeOf(session.userId)
    const t = i18nManager.locale(locale)
    await this.sessions.waitForUser(
      session,
      t.t('common.assistant.screenControl.onlyYou', {
        target: target ?? t.t('common.assistant.screenControl.unknownTarget'),
      })
    )
  }

  async localeOf(userId: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    return recipient?.locale ?? 'en'
  }

  /** The user's date, which a model does not know by itself. */
  async todayOf(userId: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    const now = DateTime.now()
    return now.setZone(recipient?.timezone).toISODate() ?? now.toFormat('yyyy-MM-dd')
  }
}

/**
 * What the user reads. The kind of step is ours; only the target comes from a
 * model that saw the screen. Typed text is told by its length (DC-21).
 */
function describe(locale: string, action: DeviceAction, target: string | null): string {
  const i18n = i18nManager.locale(locale)
  const t = (key: string, params?: Record<string, string | number>) =>
    i18n.t(`common.assistant.screenControl.${key}`, params)
  return t(`steps.${action.type}`, {
    target: target ?? t('unknownTarget'),
    keys: action.type === 'press' ? action.keys.join(' + ') : '',
    count: action.type === 'type' ? action.text.length : 0,
  })
}
