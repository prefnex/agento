import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import WorkLoop from '#agent/computer_work/work_loop'
import ScreenControlLoop from '#agent/screen_control/screen_control_loop'
import { DeferredJobError, defineJob } from '#jobs/define_job'
import ScreenControlSessionService, {
  SCREEN_CONTROL_SESSION_JOB_NAME,
} from '#services/screen_control/screen_control_session_service'

/** A closing worker still listens for a moment, and would take the session back itself. */
const HANDOVER_MS = 3000

/**
 * Runs one session on a device: its screen (T306 DC-10) or work (T307 CW-01). Run again after a worker
 * died or handed it over, it looks first and never repeats a command (DC-22).
 */
export const screenControlSessionJob = defineJob({
  name: SCREEN_CONTROL_SESSION_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({ sessionId: vine.string().uuid() }),
  async handle({ sessionId }, { closing }) {
    const sessions = await app.container.make(ScreenControlSessionService)
    const session = await sessions.current(sessionId)
    const loop = await app.container.make(session?.kind === 'work' ? WorkLoop : ScreenControlLoop)
    const isHandedOver = await loop.run(sessionId, closing)
    if (isHandedOver) {
      throw new DeferredJobError(Date.now() + HANDOVER_MS)
    }
  },
})
