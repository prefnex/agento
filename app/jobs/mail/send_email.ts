import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'
import MailService from '#services/mail/mail_service'

export const sendEmailJob = defineJob({
  name: 'mail.send',
  queue: 'outbound',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    messageKey: vine.string().trim().minLength(1).maxLength(120),
    params: vine.record(vine.unionOfTypes([vine.string(), vine.number()])).optional(),
  }),
  async handle(data, context) {
    const mailService = await app.container.make(MailService)
    try {
      await mailService.deliverForUser(data.userId, data.messageKey, data.params ?? {})
    } catch (error) {
      if (context.isFinalAttempt) {
        logger
          .use('app')
          .error(
            { userId: data.userId, messageKey: data.messageKey },
            'System email send failed after all retry attempts'
          )
      }
      throw error
    }
  },
})
