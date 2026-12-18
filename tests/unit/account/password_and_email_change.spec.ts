import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import ace from '@adonisjs/core/services/ace'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import AuthToken from '#models/auth_token'
import ActivityLog from '#models/activity_log'
import PasswordResetService from '#services/account/password_reset_service'
import CredentialChangeService from '#services/account/credential_change_service'
import ReauthService, { REAUTH_WINDOW_MS } from '#services/account/reauth_service'
import UserRepository from '#repositories/account/user_repository'
import MailSettingsService from '#services/settings/mail_settings_service'
import mail from '@adonisjs/mail/services/main'
import { sendEmailJob } from '#jobs/mail/send_email'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'
import MailNotConfiguredException from '#exceptions/account/mail_not_configured_exception'
import ResetUserPassword from '../../../commands/reset_user_password.js'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const OLD_PASSWORD = 'secret-password'
const NEW_PASSWORD = 'new-secret-password'

async function captureRejection(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn()
  } catch (error: any) {
    return error
  }
  throw new Error('Expected operation to reject, but it succeeded')
}

function payloadOf(job: any): any {
  return job.data?.data
}

async function queuedMailJobs(userId: string, messageKey: string): Promise<any[]> {
  const queue = (await app.container.make('queue')) as any
  const jobs = await queue
    .getQueue('outbound')
    .getJobs(['wait', 'delayed', 'prioritized', 'waiting-children', 'paused'])
  return jobs.filter(
    (job: any) => job.data?.data?.userId === userId && job.data?.data?.messageKey === messageKey
  )
}

async function waitForQueuedMailJobs(
  userId: string,
  messageKey: string,
  count = 1
): Promise<any[]> {
  const deadline = Date.now() + 5_000
  let jobs: any[] = []
  while (Date.now() < deadline) {
    jobs = await queuedMailJobs(userId, messageKey)
    if (jobs.length >= count) return jobs
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for ${count} queued "${messageKey}" job(s) for user ${userId}`)
}

function tokenFromActionUrl(actionUrl: string, pathPrefix: string): string {
  const match = actionUrl.match(new RegExp(`${pathPrefix}/([^?]+)`))
  if (!match) throw new Error(`No token in actionUrl: ${actionUrl}`)
  return match[1]
}

function actionUrlFromHtml(html: string, pathPrefix: string): string {
  const decoded = html.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  const match = decoded.match(new RegExp(`href="([^"]*${pathPrefix}/[^"]*)"`))
  if (!match) throw new Error(`No actionUrl in email html: ${html}`)
  return match[1]
}

function lastSentHtml(fake: any): string {
  const sent = fake.messages.sent()
  const last = sent[sent.length - 1]
  return String(last.nodeMailerMessage.html ?? '')
}

function recipientsOf(fake: any): string[] {
  return fake.messages
    .sent()
    .map((message: any) => JSON.stringify(message.nodeMailerMessage?.to ?? ''))
}

/**
 * Simulates the `mail.send` worker picking up a queued job: the job issues a
 * fresh token at send time and renders the email, so the signed link only
 * exists in the sent message (never in the queued payload, SCR-05/T401).
 */
async function runQueuedMailJob(
  userId: string,
  messageKey: string,
  fake: any,
  index = 0
): Promise<string> {
  const rows = await waitForQueuedMailJobs(userId, messageKey, index + 1)
  const payload = payloadOf(rows[index])
  await sendEmailJob.handle(payload, { version: 1, isFinalAttempt: true })
  return lastSentHtml(fake)
}

function minutesUntil(expiresAt: DateTime): number {
  return (expiresAt.toMillis() - DateTime.now().toMillis()) / 60_000
}

test.group('Password reset, re-auth and credential change (K019)', (group) => {
  group.tap((t) => t.timeout(15_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    const settings = await app.container.make(MailSettingsService)
    settings.clearCache()
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC1/AC2: reset issues a 1-hour single-use token at send time, logs it, queues the changed notice, and leaves zero raw tokens in outbox/Redis', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Reset User',
      email: 'reset-user@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const passwordReset = await app.container.make(PasswordResetService)
    assert.isTrue(await passwordReset.isAvailable())

    await passwordReset.requestReset(user.email)

    // SCR-05/T401/K018-Q1: queued job is tokenless; no token row exists yet.
    const rows = await waitForQueuedMailJobs(user.id, 'password_reset')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].queueName, 'outbound')
    assert.notInclude(JSON.stringify(rows[0].data), '/reset-password/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')
    assert.isUndefined(payloadOf(rows[0]).params?.actionUrl)
    assert.isUndefined(payloadOf(rows[0]).params?.token)
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 0)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedMailJob(user.id, 'password_reset', fake)
    assert.include(actionUrl, '/reset-password/')
    assert.include(actionUrl, 'signature=')

    const rawToken = tokenFromActionUrl(actionUrl, '/reset-password')
    // The raw token never entered the queued (Redis-backed) payload.
    assert.notInclude(JSON.stringify(rows[0].data), rawToken)

    const tokens = await AuthToken.query().where('user_id', user.id)
    assert.lengthOf(tokens, 1)
    assert.equal(tokens[0].purpose, 'reset_password')
    assert.isNull(tokens[0].usedAt)
    assert.isAtLeast(minutesUntil(tokens[0].expiresAt), 50)
    assert.isAtMost(minutesUntil(tokens[0].expiresAt), 70)

    const resetUserId = await passwordReset.resetPassword(rawToken, NEW_PASSWORD)
    assert.equal(resetUserId, user.id)

    const users = await app.container.make(UserRepository)
    const verified = await users.verifyCredentials(user.email, NEW_PASSWORD)
    assert.equal(verified.id, user.id)
    const stale = await captureRejection(() => users.verifyCredentials(user.email, OLD_PASSWORD))
    assert.equal(stale.code, 'E_INVALID_CREDENTIALS')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_reset')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].result, 'success')

    const notices = await waitForQueuedMailJobs(user.id, 'password_changed_notice')
    assert.lengthOf(notices, 1)
    assert.notInclude(JSON.stringify(notices[0].data), rawToken)

    const consumed = await AuthToken.query().where('user_id', user.id).firstOrFail()
    assert.isNotNull(consumed.usedAt)

    // Single use: a second attempt with the same token fails (DAC-33).
    const second = await captureRejection(() =>
      passwordReset.resetPassword(rawToken, 'another-new-password')
    )
    assert.instanceOf(second, InvalidAuthTokenException)
    assert.equal(second.code, 'INVALID_AUTH_TOKEN')

    // Uniform no-op (ACC-07): unknown emails queue nothing.
    await passwordReset.requestReset('nobody@test.local')
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.lengthOf(await queuedMailJobs(user.id, 'password_reset'), 1)
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 1)

    // Suspended accounts are skipped too.
    const suspended = await User.create({
      fullName: 'Suspended Reset',
      email: 'suspended-reset@test.local',
      password: OLD_PASSWORD,
      status: 'suspended',
      emailVerifiedAt: DateTime.now(),
    })
    await passwordReset.requestReset(suspended.email)
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.lengthOf(await queuedMailJobs(suspended.id, 'password_reset'), 0)
  })

  test('AC3: resetPasswordFromCli resets the password and logs account.password_reset via admin', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Cli User',
      email: 'cli-reset@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const passwordReset = await app.container.make(PasswordResetService)

    assert.isFalse(await passwordReset.resetPasswordFromCli('missing@test.local', NEW_PASSWORD))
    assert.isTrue(await passwordReset.resetPasswordFromCli(user.email, NEW_PASSWORD))

    const users = await app.container.make(UserRepository)
    const verified = await users.verifyCredentials(user.email, NEW_PASSWORD)
    assert.equal(verified.id, user.id)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_reset')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].params?.via, 'admin')
  })

  test('AC3/R4: ace user:reset-password resets a password and exits 1 for unknown emails and short passwords', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Ace Cli User',
      email: 'ace-reset@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const command = await ace.create(ResetUserPassword, [user.email, `--password=${NEW_PASSWORD}`])
    await command.exec()
    command.assertExitCode(0)

    const users = await app.container.make(UserRepository)
    const verified = await users.verifyCredentials(user.email, NEW_PASSWORD)
    assert.equal(verified.id, user.id)

    const missing = await ace.create(ResetUserPassword, [
      'missing-ace@test.local',
      `--password=${NEW_PASSWORD}`,
    ])
    await missing.exec()
    missing.assertExitCode(1)

    const short = await ace.create(ResetUserPassword, [user.email, '--password=short'])
    await short.exec()
    short.assertExitCode(1)

    // The rejected attempts changed nothing and logged nothing extra.
    await users.verifyCredentials(user.email, NEW_PASSWORD)
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_reset')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].params?.via, 'admin')
  })

  test('R3: requestEmailChange refuses without logging when mail is unconfigured (EML-09)', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'No Mail Request User',
      email: 'no-mail-request@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const credentialChange = await app.container.make(CredentialChangeService)
    const refused = await captureRejection(() =>
      credentialChange.requestEmailChange(
        { userId: user.id, via: 'dashboard' },
        'never-queued@test.local'
      )
    )
    assert.instanceOf(refused, MailNotConfiguredException)
    assert.equal(refused.code, 'MAIL_NOT_CONFIGURED')
    assert.equal(refused.status, 404)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_change_requested')
    assert.lengthOf(logs, 0)
    assert.lengthOf(await queuedMailJobs(user.id, 'email_change_confirm'), 0)
    assert.lengthOf(await queuedMailJobs(user.id, 'email_change_requested_notice'), 0)
  })

  test('AC4: ReauthService stays fresh for 15 minutes and throws past the window (IAM-14)', async ({
    assert,
  }) => {
    assert.equal(REAUTH_WINDOW_MS, 15 * 60 * 1000)

    const reauth = await app.container.make(ReauthService)
    const now = 1_700_000_000_000

    assert.isTrue(reauth.isFresh(now, now))
    assert.isTrue(reauth.isFresh(now - REAUTH_WINDOW_MS, now))
    assert.isFalse(reauth.isFresh(now - REAUTH_WINDOW_MS - 1, now))
    assert.isFalse(reauth.isFresh(undefined, now))
    assert.isFalse(reauth.isFresh(null, now))
    assert.isFalse(reauth.isFresh('1700000000000', now))

    reauth.assertFresh(now - REAUTH_WINDOW_MS, now)

    const stale = await captureRejection(async () =>
      reauth.assertFresh(now - REAUTH_WINDOW_MS - 1, now)
    )
    assert.instanceOf(stale, ReauthRequiredException)
    assert.equal(stale.code, 'REAUTH_REQUIRED')
    assert.equal(stale.status, 423)

    const user = await User.create({
      fullName: 'Reauth User',
      email: 'reauth-user@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const before = Date.now()
    const timestamp = await reauth.verifyPasswordForUser(user.id, OLD_PASSWORD)
    assert.isAtLeast(timestamp, before)
    assert.isAtMost(timestamp, Date.now())
    assert.isTrue(reauth.isFresh(timestamp))

    const wrong = await captureRejection(() =>
      reauth.verifyPasswordForUser(user.id, 'wrong-password')
    )
    assert.equal(wrong.code, 'E_INVALID_CREDENTIALS')
  })

  test('changePassword verifies the current password, updates it, logs it and queues the notice (EML-07)', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Change Password User',
      email: 'change-pw@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const credentialChange = await app.container.make(CredentialChangeService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    const wrong = await captureRejection(() =>
      credentialChange.changePassword(actor, 'not-the-password', NEW_PASSWORD)
    )
    assert.equal(wrong.code, 'E_INVALID_CREDENTIALS')

    const users = await app.container.make(UserRepository)
    await users.verifyCredentials(user.email, OLD_PASSWORD)

    await credentialChange.changePassword(actor, OLD_PASSWORD, NEW_PASSWORD)
    await users.verifyCredentials(user.email, NEW_PASSWORD)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.password_changed')
    assert.lengthOf(logs, 1)

    const notices = await waitForQueuedMailJobs(user.id, 'password_changed_notice')
    assert.lengthOf(notices, 1)
  })

  test('AC5: email change confirms to the new address, warns the old address, and completes with a notice to the old address (EML-08)', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const oldEmail = 'old-address@test.local'
    const newEmail = 'new-address@test.local'
    const user = await User.create({
      fullName: 'Email Change User',
      email: oldEmail,
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const other = await User.create({
      fullName: 'Other User',
      email: 'other-address@test.local',
      password: OLD_PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })

    const credentialChange = await app.container.make(CredentialChangeService)
    const actor = { userId: user.id, via: 'dashboard' as const }

    // Taken addresses (and the current one) are rejected up front.
    const taken = await captureRejection(() =>
      credentialChange.requestEmailChange(actor, other.email)
    )
    assert.instanceOf(taken, EmailAlreadyRegisteredException)
    const same = await captureRejection(() => credentialChange.requestEmailChange(actor, oldEmail))
    assert.instanceOf(same, EmailAlreadyRegisteredException)
    assert.lengthOf(await AuthToken.query().where('user_id', user.id), 0)

    await credentialChange.requestEmailChange(actor, newEmail)

    // Dual alerts queued tokenless (K018-Q1): confirm carries only the
    // pending address; the warning goes out under the same user id.
    const confirms = await waitForQueuedMailJobs(user.id, 'email_change_confirm')
    assert.lengthOf(confirms, 1)
    assert.equal(payloadOf(confirms[0]).params?.newEmail, newEmail)
    assert.notInclude(JSON.stringify(confirms[0].data), '/confirm-email-change/')
    assert.notInclude(JSON.stringify(confirms[0].data), 'signature=')
    assert.isUndefined(payloadOf(confirms[0]).params?.actionUrl)
    assert.isUndefined(payloadOf(confirms[0]).params?.token)

    const warnings = await waitForQueuedMailJobs(user.id, 'email_change_requested_notice')
    assert.lengthOf(warnings, 1)
    assert.equal(payloadOf(warnings[0]).params?.newEmail, newEmail)
    assert.notInclude(JSON.stringify(warnings[0].data), '/confirm-email-change/')
    assert.notInclude(JSON.stringify(warnings[0].data), 'signature=')

    // No token exists until the confirm job runs at send time.
    assert.lengthOf(
      await AuthToken.query().where('user_id', user.id).where('purpose', 'change_email'),
      0
    )

    const fake = mail.fake()
    cleanup(() => mail.restore())

    // Requested notice (warning) is delivered to the OLD address.
    const warningHtml = await runQueuedMailJob(user.id, 'email_change_requested_notice', fake)
    assert.include(warningHtml, 'An email change was requested')
    assert.include(recipientsOf(fake).join(','), oldEmail)

    // Confirmation link is delivered to the NEW address (EML-08).
    const confirmHtml = await runQueuedMailJob(user.id, 'email_change_confirm', fake)
    const actionUrl = actionUrlFromHtml(confirmHtml, '/confirm-email-change')
    assert.include(actionUrl, 'signature=')
    assert.include(recipientsOf(fake).join(','), newEmail)

    const rawToken = tokenFromActionUrl(actionUrl, '/confirm-email-change')
    assert.notInclude(JSON.stringify(confirms[0].data), rawToken)
    assert.notInclude(JSON.stringify(warnings[0].data), rawToken)

    const tokens = await AuthToken.query()
      .where('user_id', user.id)
      .where('purpose', 'change_email')
    assert.lengthOf(tokens, 1)
    assert.equal(tokens[0].newEmail, newEmail)
    assert.isNull(tokens[0].usedAt)
    assert.isAtLeast(minutesUntil(tokens[0].expiresAt), 1400)
    assert.isAtMost(minutesUntil(tokens[0].expiresAt), 1480)

    const requestedLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_change_requested')
    assert.lengthOf(requestedLogs, 1)

    const confirmedUserId = await credentialChange.confirmEmailChange(rawToken)
    assert.equal(confirmedUserId, user.id)

    const reloaded = await User.findOrFail(user.id)
    assert.equal(reloaded.email, newEmail)
    assert.isNotNull(reloaded.emailVerifiedAt)

    const changedLogs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_changed')
    assert.lengthOf(changedLogs, 1)

    // Completion notice is queued to the user but must be SENT to the old
    // address (EML-08), which the job resolves from the queued params.
    const completions = await waitForQueuedMailJobs(user.id, 'email_change_completed_notice')
    assert.lengthOf(completions, 1)
    assert.equal(payloadOf(completions[0]).params?.oldEmail, oldEmail)
    assert.equal(payloadOf(completions[0]).params?.newEmail, newEmail)
    assert.notInclude(JSON.stringify(completions[0].data), rawToken)

    const completionHtml = await runQueuedMailJob(user.id, 'email_change_completed_notice', fake)
    assert.include(completionHtml, oldEmail)
    assert.isTrue(
      recipientsOf(fake).some((recipient) => recipient.includes(oldEmail)),
      'completion notice must be addressed to the old email'
    )

    // Single use (DAC-33).
    const second = await captureRejection(() => credentialChange.confirmEmailChange(rawToken))
    assert.instanceOf(second, InvalidAuthTokenException)
  })
})
