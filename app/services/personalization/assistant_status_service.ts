import type { DateTime } from 'luxon'
import {
  isAssistantPaused,
  type AssistantPauseState,
} from '#services/account/account_lifecycle_service'
export type AssistantStatusState = 'idle' | 'working' | 'paused'

export type AssistantStatus = {
  state: AssistantStatusState
  taskTitle: string | null
}

/** Plain pause state (the Lucid `User.status` column widens to string). */
export type AssistantPauseInput = {
  status: string
  pausedUntil: DateTime | null
}

/**
 * Runtime assistant status for the dashboard indicator (ACC-28).
 * Never stored as a column (database.md §2): `paused` follows the
 * K023/ACC-13 helper semantics — only while `status = 'paused'` and
 * `paused_until` is null or still in the future. `working` (with the
 * active task title) arrives with R34's task queries; until then the
 * unpaused assistant reads `idle`.
 */
export default class AssistantStatusService {
  getStatus(user: AssistantPauseInput): AssistantStatus {
    if (isAssistantPaused(user as AssistantPauseState)) {
      return { state: 'paused', taskTitle: null }
    }
    return { state: 'idle', taskTitle: null }
  }

  forUser(user: AssistantPauseInput): AssistantStatus {
    return this.getStatus(user)
  }
}
