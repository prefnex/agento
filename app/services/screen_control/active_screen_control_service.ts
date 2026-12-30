import { inject } from '@adonisjs/core'
import ScreenControlSessionRepository from '#repositories/screen_control/screen_control_session_repository'

/** Whether the assistant holds the user's mouse right now (P026 SCN-21). */
@inject()
export default class ActiveScreenControlService {
  constructor(private sessions: ScreenControlSessionRepository) {}

  /** False while every session is paused or waiting for the user: then a click is theirs. */
  async isControlling(userId: string): Promise<boolean> {
    const active = await this.sessions.findActiveForUser(userId)
    return active.some(({ status }) => status === 'running')
  }
}
