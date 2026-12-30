import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'
import type {
  DeviceSessionKind,
  ScreenControlEndReason,
  ScreenControlSessionStatus,
} from '#contracts/screen_control'
import ScreenControlSession from '#models/screen_control_session'

export interface NewScreenControlSession {
  userId: string
  taskId: string
  deviceId: string
  kind: DeviceSessionKind
  folder: string | null
  startedAt: DateTime
  expiresAt: DateTime
}

/** Every change is conditional on the state it starts from (DAC-33). */
export default class ScreenControlSessionRepository {
  create(
    record: NewScreenControlSession,
    trx: TransactionClientContract
  ): Promise<ScreenControlSession> {
    return ScreenControlSession.create(
      { ...record, status: 'running', stepsCount: 0 },
      { client: trx }
    )
  }

  findById(id: string): Promise<ScreenControlSession | null> {
    return ScreenControlSession.find(id)
  }

  findActiveForUser(userId: string): Promise<ScreenControlSession[]> {
    return ScreenControlSession.query()
      .withScopes((scope) => scope.forUser(userId))
      .whereNot('status', 'ended')
      .orderBy('startedAt', 'desc')
  }

  findActiveForDevice(userId: string, deviceId: string): Promise<ScreenControlSession | null> {
    return ScreenControlSession.query()
      .withScopes((scope) => scope.forUser(userId))
      .where('deviceId', deviceId)
      .whereNot('status', 'ended')
      .first()
  }

  findExpired(now: DateTime, limit = 100): Promise<ScreenControlSession[]> {
    return ScreenControlSession.query()
      .whereNot('status', 'ended')
      .where('expiresAt', '<=', now.toJSDate())
      .limit(limit)
  }

  async changeStatus(
    id: string,
    from: readonly ScreenControlSessionStatus[],
    to: Exclude<ScreenControlSessionStatus, 'ended'>
  ): Promise<boolean> {
    const [updated] = await ScreenControlSession.query()
      .where('id', id)
      .whereIn('status', [...from])
      .update({ status: to })
    return updated > 0
  }

  async end(
    id: string,
    reason: ScreenControlEndReason,
    now: DateTime,
    trx: TransactionClientContract
  ): Promise<boolean> {
    const [updated] = await ScreenControlSession.query({ client: trx })
      .where('id', id)
      .whereNot('status', 'ended')
      .update({ status: 'ended', endReason: reason, endedAt: now.toJSDate() })
    return updated > 0
  }

  /**
   * Counts one step of a running session. False when it no longer runs, or
   * when another worker counted a step since: only one of them may go on.
   */
  async countStep(id: string, expected: number): Promise<boolean> {
    const [updated] = await ScreenControlSession.query()
      .where('id', id)
      .where('status', 'running')
      .where('stepsCount', expected)
      .update({ stepsCount: expected + 1 })
    return updated > 0
  }
}
