import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import ScreenControlLoop from '#agent/screen_control/screen_control_loop'
import { defineJob } from '#jobs/define_job'
import { SCREEN_CONTROL_SESSION_JOB_NAME } from '#services/screen_control/screen_control_session_service'

/**
 * Runs one screen control session (T306 DC-10). Run again after a worker
 * died, it looks at the screen first and never repeats a command (DC-22).
 */
export const screenControlSessionJob = defineJob({
  name: SCREEN_CONTROL_SESSION_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({ sessionId: vine.string().uuid() }),
  async handle({ sessionId }) {
    const loop = await app.container.make(ScreenControlLoop)
    await loop.run(sessionId)
  },
})
