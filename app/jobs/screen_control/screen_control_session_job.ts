import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import WorkLoop from '#agent/computer_work/work_loop'
import ScreenControlLoop from '#agent/screen_control/screen_control_loop'
import { defineJob } from '#jobs/define_job'
import ScreenControlSessionService, {
  SCREEN_CONTROL_SESSION_JOB_NAME,
} from '#services/screen_control/screen_control_session_service'

/**
 * Runs one session on a device: its screen (T306 DC-10) or work (T307 CW-01). Run again after a worker
 * died, it looks at the screen first and never repeats a command (DC-22).
 */
export const screenControlSessionJob = defineJob({
  name: SCREEN_CONTROL_SESSION_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({ sessionId: vine.string().uuid() }),
  async handle({ sessionId }) {
    const sessions = await app.container.make(ScreenControlSessionService)
    const session = await sessions.current(sessionId)
    const loop = await app.container.make(session?.kind === 'work' ? WorkLoop : ScreenControlLoop)
    await loop.run(sessionId)
  },
})
