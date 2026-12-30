import { inject } from '@adonisjs/core'
import type { ScreenControlAvailability } from '#contracts/screen_control'
import ScreenControlSessionRepository from '#repositories/screen_control/screen_control_session_repository'
import DeviceService from '#services/account/device_service'
import ConversationService from '#services/conversations/conversation_service'

/** What the assistant is doing on the user's screens right now (P026). */
@inject()
export default class ActiveScreenControlService {
  constructor(
    private sessions: ScreenControlSessionRepository,
    private conversations: ConversationService,
    private devices: DeviceService
  ) {}

  /**
   * False while every session is paused or waiting for the user: then a click
   * is theirs (SCN-21). Work never has the mouse (T307 CW-03).
   */
  async isControlling(userId: string): Promise<boolean> {
    const active = await this.sessions.findActiveForUser(userId)
    return active.some(({ kind, status }) => kind === 'screen' && status === 'running')
  }

  /** For the chat, so the assistant knows what it is doing there too (SCN-02). */
  async list(userId: string): Promise<NonNullable<ScreenControlAvailability['sessions']>> {
    const active = await this.sessions.findActiveForUser(userId)
    if (active.length === 0) {
      return []
    }
    const devices = await this.devices.listActiveForUser(userId)
    return Promise.all(
      active.map(async ({ kind, taskId, deviceId, status }) => {
        const task = await this.conversations.findTaskForUser(userId, taskId)
        return {
          kind,
          device: devices.find(({ id }) => id === deviceId)?.deviceLabel ?? '',
          goal: task?.title ?? '',
          status: status as 'running' | 'paused' | 'waiting_approval',
        }
      })
    )
  }
}
