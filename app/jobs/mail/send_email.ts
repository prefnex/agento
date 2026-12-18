import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob } from '#jobs/define_job'
import MailService from '#services/mail/mail_service'
import EmailVerificationService from '#services/account/email_verification_service'
import PasswordResetService from '#services/account/password_reset_service'
import CredentialChangeService from '#services/account/credential_change_service'
import UserRecipientService from '#services/account/user_recipient_service'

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
      const params = { ...(data.params ?? {}) }
      if (data.messageKey === 'verify_email') {
        // SCR-05/T401: the raw token and signed URL are created here, at send
        // time, and passed to the renderer in memory only. They are never in
        // the outbox/BullMQ payload and must never be logged.
        const emailVerification = await app.container.make(EmailVerificationService)
        params.actionUrl = await emailVerification.issueFreshVerificationLink(data.userId)
        await mailService.deliverForUser(data.userId, data.messageKey, params)
        return
      }

      if (data.messageKey === 'password_reset') {
        // SCR-05/T401: same send-time issuance as `verify_email` above.
        const passwordReset = await app.container.make(PasswordResetService)
        params.actionUrl = await passwordReset.issueFreshResetLink(data.userId)
        await mailService.deliverForUser(data.userId, data.messageKey, params)
        return
      }

      if (data.messageKey === 'email_change_confirm') {
        // EML-08: the confirmation link goes to the NEW address, not the
        // user's current one. The recipient's locale/timezone are still
        // resolved from the user record at send time (EML-04).
        const newEmail =
          typeof params.newEmail === 'string' && params.newEmail.length > 0 ? params.newEmail : null
        if (!newEmail) {
          throw new Error('email_change_confirm job is missing the newEmail param')
        }
        const credentialChange = await app.container.make(CredentialChangeService)
        const recipients = await app.container.make(UserRecipientService)
        const recipient = await recipients.findRecipientById(data.userId)
        if (!recipient) {
          logger
            .use('app')
            .warn(
              { userId: data.userId, messageKey: data.messageKey },
              'System email skipped: recipient user missing'
            )
          return
        }
        const actionUrl = await credentialChange.issueFreshEmailChangeLink(data.userId, newEmail)
        await mailService.send({
          to: newEmail,
          locale: recipient.locale,
          timezone: recipient.timezone,
          messageKey: data.messageKey,
          params: { ...params, actionUrl, newEmail },
        })
        return
      }

      if (data.messageKey === 'email_change_completed_notice') {
        // EML-08: the completion alert goes to the OLD address. The user's
        // record already carries the new email by the time this job runs,
        // so `deliverForUser` would mail the wrong inbox.
        const oldEmail =
          typeof params.oldEmail === 'string' && params.oldEmail.length > 0 ? params.oldEmail : null
        if (!oldEmail) {
          throw new Error('email_change_completed_notice job is missing the oldEmail param')
        }
        const recipients = await app.container.make(UserRecipientService)
        const recipient = await recipients.findRecipientById(data.userId)
        if (!recipient) {
          logger
            .use('app')
            .warn(
              { userId: data.userId, messageKey: data.messageKey },
              'System email skipped: recipient user missing'
            )
          return
        }
        await mailService.send({
          to: oldEmail,
          locale: recipient.locale,
          timezone: recipient.timezone,
          messageKey: data.messageKey,
          params,
        })
        return
      }

      await mailService.deliverForUser(data.userId, data.messageKey, params)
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
