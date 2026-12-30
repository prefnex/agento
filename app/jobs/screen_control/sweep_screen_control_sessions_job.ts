import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { defineJob } from '#jobs/define_job'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'

/** Ends sessions past their time whose job is gone, so their device is free again (DC-13). */
export const sweepScreenControlSessionsJob = defineJob({
  name: 'screen_control.sweep',
  queue: 'maintenance',
  version: 1,
  payload: vine.create({}),
  async handle() {
    const sessions = await app.container.make(ScreenControlSessionService)
    await sessions.sweep()
  },
})
