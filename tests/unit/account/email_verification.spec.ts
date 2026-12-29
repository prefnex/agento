import { createHash } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import User from '#models/user'
import AuthToken from '#models/auth_token'
import ActivityLog from '#models/activity_log'
import AccountService from '#services/account/account_service'
import AuthTokenService from '#services/account/auth_token_service'
import EmailVerificationService from '#services/account/email_verification_service'
import MailSettingsService from '#services/settings/mail_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import MailService from '#services/mail/mail_service'
import mail from '@adonisjs/mail/services/main'
import AuthTokenRepository from '#repositories/account/auth_token_repository'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import EmailNotVerifiedException from '#exceptions/account/email_not_verified_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import { sendEmailJob } from '#jobs/mail/send_email'
import RegistrationGate, {
  type RegistrationGateDecision,
  type RegistrationGateInput,
} from '#contracts/extensions/registration_gate'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import LegalSettingsService from '#services/settings/legal_settings_service'
import TermsAcceptanceRequiredException from '#exceptions/account/terms_acceptance_required_exception'

class RejectingRegistrationGate extends RegistrationGate {
  async evaluate(_input: RegistrationGateInput): Promise<RegistrationGateDecision> {
    return { status: 'reject', reasonCode: 'auth.registration.closed' }
  }
}

class AdmittingRegistrationGate extends RegistrationGate {
  async evaluate(_input: RegistrationGateInput): Promise<RegistrationGateDecision> {
    return { status: 'admit' }
  }
}

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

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

function tokenFromActionUrl(actionUrl: string): string {
  const match = actionUrl.match(/\/verify-email\/confirm\/([^?]+)/)
  if (!match) throw new Error(`No verification token in actionUrl: ${actionUrl}`)
  return match[1]
}

function actionUrlFromHtml(html: string): string {
  const decoded = html.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  const match = decoded.match(/href="([^"]*\/verify-email\/confirm\/[^"]*)"/)
  if (!match) throw new Error(`No verification actionUrl in email html: ${html}`)
  return match[1]
}

/**
 * Simulates the `mail.send` worker picking up the queued verify_email job:
 * the job issues a fresh token at send time and renders the email, so the
 * signed link only exists in the sent message (never in the queued payload).
 */
async function runQueuedVerifyEmailJob(userId: string, fake: any, index = 0): Promise<string> {
  const rows = await waitForQueuedMailJobs(userId, 'verify_email')
  const payload = payloadOf(rows[index])
  await sendEmailJob.handle(payload, { version: 1, isFinalAttempt: true })
  const sent = fake.messages.sent()
  const html = String(sent[sent.length - 1].nodeMailerMessage.html ?? '')
  return actionUrlFromHtml(html)
}

test.group('Email verification (K018)', (group) => {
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

  test('AC1: auth_tokens stores only the SHA-256 token hash and enforces the purpose CHECK', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Token Owner',
      email: 'token-owner@test.local',
      password: 'secret-password',
    })
    const other = await User.create({
      fullName: 'Other User',
      email: 'token-other@test.local',
      password: 'secret-password',
    })

    const columns = await db
      .from('information_schema.columns')
      .select('column_name', 'data_type', 'udt_name', 'is_nullable')
      .where({ table_schema: 'public', table_name: 'auth_tokens' })
    const byName = new Map<string, any>(columns.map((row: any) => [row.column_name, row]))
    assert.equal(byName.get('token_hash').udt_name, 'bytea')
    assert.equal(byName.get('token_hash').is_nullable, 'NO')
    assert.equal(byName.get('new_email').udt_name, 'citext')
    assert.equal(byName.get('new_email').is_nullable, 'YES')
    assert.equal(byName.get('used_at').is_nullable, 'YES')
    assert.equal(byName.get('expires_at').is_nullable, 'NO')

    const indexes = await db
      .from('pg_indexes')
      .select('indexname')
      .where({ tablename: 'auth_tokens', indexname: 'auth_tokens_user_id_purpose_idx' })
    assert.lengthOf(indexes, 1)

    const tokenService = await app.container.make(AuthTokenService)
    const issued = await tokenService.issue({
      userId: user.id,
      purpose: 'verify_email',
      ttlMinutes: 1440,
    })

    const stored = await AuthToken.query().where('user_id', user.id).firstOrFail()
    assert.equal(
      stored.tokenHash.toString('hex'),
      createHash('sha256').update(issued.rawToken).digest('hex')
    )
    assert.isFalse(stored.tokenHash.toString('utf8').includes(issued.rawToken))
    assert.isFalse(
      JSON.stringify({ tokenHash: stored.tokenHash.toString('hex') }).includes(issued.rawToken)
    )
    assert.isNull(stored.usedAt)
    assert.isNull(stored.newEmail)
    assert.isTrue(stored.expiresAt > DateTime.now())

    const repository = await app.container.make(AuthTokenRepository)
    assert.lengthOf(await repository.listForUser(user.id), 1)
    assert.lengthOf(await repository.listForUser(user.id, 'verify_email'), 1)
    assert.lengthOf(await repository.listForUser(user.id, 'reset_password'), 0)
    assert.lengthOf(await repository.listForUser(other.id), 0)

    const invalid = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await repository.createToken(
          {
            userId: user.id,
            purpose: 'bogus_purpose' as never,
            tokenHash: Buffer.alloc(32, 1),
            expiresAt: DateTime.now().plus({ hours: 1 }),
          },
          trx
        )
      })
    })
    assert.equal(invalid.code, '23514')
  })

  test('AC2 & AC3: verify marks the email verified once, logs it, and rejects reuse and expiry', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Unverified User',
      email: 'unverified@test.local',
      password: 'secret-password',
    })

    const verification = await app.container.make(EmailVerificationService)
    const tokenService = await app.container.make(AuthTokenService)

    assert.isTrue(await verification.isVerificationRequired())

    const blocked = await captureRejection(() => verification.assertEmailVerified(user))
    assert.instanceOf(blocked, EmailNotVerifiedException)
    assert.equal(blocked.code, 'EMAIL_NOT_VERIFIED')
    assert.equal(blocked.status, 403)

    const issued = await tokenService.issue({
      userId: user.id,
      purpose: 'verify_email',
      ttlMinutes: 1440,
    })

    const verifiedUserId = await verification.verify(issued.rawToken)
    assert.equal(verifiedUserId, user.id)

    const reloaded = await User.findOrFail(user.id)
    assert.isNotNull(reloaded.emailVerifiedAt)
    await verification.assertEmailVerified(reloaded)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.email_verified')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].result, 'success')

    const secondClick = await captureRejection(() => verification.verify(issued.rawToken))
    assert.instanceOf(secondClick, InvalidAuthTokenException)
    assert.equal(secondClick.code, 'INVALID_AUTH_TOKEN')
    assert.equal(secondClick.status, 400)

    const expired = await tokenService.issue({
      userId: user.id,
      purpose: 'verify_email',
      ttlMinutes: -10,
    })
    const expiredClick = await captureRejection(() => verification.verify(expired.rawToken))
    assert.instanceOf(expiredClick, InvalidAuthTokenException)
    assert.equal(expiredClick.code, 'INVALID_AUTH_TOKEN')

    const wrongPurpose = await tokenService.issue({
      userId: user.id,
      purpose: 'reset_password',
      ttlMinutes: 60,
    })
    const wrongPurposeClick = await captureRejection(() =>
      verification.verify(wrongPurpose.rawToken)
    )
    assert.instanceOf(wrongPurposeClick, InvalidAuthTokenException)
  })

  test('AC5: with mail unconfigured, registration verifies the email immediately', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => ({}))
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const verification = await app.container.make(EmailVerificationService)
    assert.isFalse(await verification.isVerificationRequired())

    const service = await app.container.make(AccountService)
    const result = await service.register({
      fullName: 'No Mail User',
      email: 'no-mail@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })

    assert.equal(result.status, 'created')
    if (result.status !== 'created') throw new Error('expected created registration')
    assert.isFalse(result.requiresEmailVerification)
    assert.isNotNull(result.user.emailVerifiedAt)

    const reloaded = await User.findOrFail(result.user.id)
    assert.isNotNull(reloaded.emailVerifiedAt)
    await verification.assertEmailVerified(reloaded)

    assert.lengthOf(await AuthToken.query().where('user_id', result.user.id), 0)
  })

  test('AC2: with mail configured, registration queues a tokenless verify_email job and leaves the user unverified', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    // The first account is the admin, verified automatically (ACC-14).
    const owner = await User.create({
      fullName: 'Instance Owner',
      email: 'mail-owner@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })
    const registrationSettings = await app.container.make(RegistrationSettingsService)
    await registrationSettings.setOpen({ userId: owner.id, via: 'admin' }, true)

    const service = await app.container.make(AccountService)
    const result = await service.register({
      fullName: 'Mail User',
      email: 'mail-configured@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })

    assert.equal(result.status, 'created')
    if (result.status !== 'created') throw new Error('expected created registration')
    assert.isTrue(result.requiresEmailVerification)

    const reloaded = await User.findOrFail(result.user.id)
    assert.isNull(reloaded.emailVerifiedAt)

    // SCR-05/T401: no token exists yet and the queued payload carries no raw
    // token or signed URL — the fresh link is issued only at send time.
    assert.lengthOf(await AuthToken.query().where('user_id', result.user.id), 0)

    const rows = await waitForQueuedMailJobs(result.user.id, 'verify_email')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].queueName, 'outbound')
    const queuedPayload = payloadOf(rows[0])
    assert.equal(queuedPayload.messageKey, 'verify_email')
    assert.notInclude(JSON.stringify(rows[0].data), '/verify-email/confirm/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')
    assert.isUndefined(queuedPayload.params?.actionUrl)
    assert.isUndefined((queuedPayload.params ?? {}).token)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedVerifyEmailJob(result.user.id, fake)
    assert.include(actionUrl, '/verify-email/confirm/')
    assert.include(actionUrl, 'signature=')

    const tokens = await AuthToken.query().where('user_id', result.user.id)
    assert.lengthOf(tokens, 1)
    assert.equal(tokens[0].purpose, 'verify_email')
    assert.isNull(tokens[0].usedAt)

    const verification = await app.container.make(EmailVerificationService)
    const verifiedUserId = await verification.verify(tokenFromActionUrl(actionUrl))
    assert.equal(verifiedUserId, result.user.id)
    const verifiedUser = await User.findOrFail(result.user.id)
    assert.isNotNull(verifiedUser.emailVerifiedAt)
  })

  test('AC4: duplicate email is enumeration-safe when mail is configured and rejected when it is not', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    let envState: Record<string, unknown> = { ...CONFIGURED_MAIL_ENV }
    const restoreEnv = settingsService.setEnvReaderForTesting(() => envState)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const existing = await User.create({
      fullName: 'Existing Owner',
      email: 'duplicate@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })

    // ACC-14: the gate runs before the duplicate-email check, so registration
    // must be open for the duplicate-email path to be reached at all.
    const registrationSettings = await app.container.make(RegistrationSettingsService)
    await registrationSettings.setOpen({ userId: existing.id, via: 'admin' }, true)

    const service = await app.container.make(AccountService)

    const pending = await service.register({
      fullName: 'Attacker',
      email: 'DUPLICATE@test.local',
      password: 'another-password',
      ageConfirmed: true,
    })
    assert.deepEqual(pending, { status: 'pending_verification' })
    assert.lengthOf(await User.query().where('email', existing.email), 1)

    const notices = await waitForQueuedMailJobs(existing.id, 'duplicate_signup_notice')
    assert.lengthOf(notices, 1)
    assert.equal(notices[0].queueName, 'outbound')

    envState = {}
    const rejected = await captureRejection(() =>
      service.register({
        fullName: 'Attacker',
        email: 'duplicate@test.local',
        password: 'another-password',
        ageConfirmed: true,
      })
    )
    assert.instanceOf(rejected, EmailAlreadyRegisteredException)
    assert.equal(rejected.code, 'EMAIL_ALREADY_REGISTERED')
    assert.equal(rejected.status, 422)
    assert.lengthOf(await queuedMailJobs(existing.id, 'duplicate_signup_notice'), 1)
  })

  test('ACC-14: registration gate and terms are evaluated before the duplicate-email check', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const existing = await User.create({
      fullName: 'Gate Owner',
      email: 'gate-owner@test.local',
      password: 'secret-password',
      emailVerifiedAt: DateTime.now(),
    })
    // Closed gate: existing and brand-new addresses get the identical error.
    // The service is resolved after the swap so it captures this gate.
    app.container.swap(RegistrationGate, () => new RejectingRegistrationGate())
    cleanup(() => app.container.restore(RegistrationGate))
    const service = await app.container.make(AccountService)

    const closedDuplicate = await captureRejection(() =>
      service.register({
        fullName: 'Attacker',
        email: 'gate-owner@test.local',
        password: 'another-password',
        ageConfirmed: true,
      })
    )
    assert.instanceOf(closedDuplicate, RegistrationClosedException)
    assert.equal(closedDuplicate.code, 'REGISTRATION_CLOSED')

    const closedNew = await captureRejection(() =>
      service.register({
        fullName: 'Newcomer',
        email: 'brand-new@test.local',
        password: 'another-password',
        ageConfirmed: true,
      })
    )
    assert.instanceOf(closedNew, RegistrationClosedException)
    assert.equal(closedNew.code, closedDuplicate.code)
    assert.lengthOf(await queuedMailJobs(existing.id, 'duplicate_signup_notice'), 0)

    // Required-but-unaccepted terms: likewise, before the duplicate check.
    // Re-resolve the service so it captures the admitting gate.
    app.container.swap(RegistrationGate, () => new AdmittingRegistrationGate())
    const admittingService = await app.container.make(AccountService)
    const legal = await app.container.make(LegalSettingsService)
    await legal.saveSettings(
      { userId: existing.id, via: 'admin' },
      {
        minimumAge: 18,
        requireTerms: true,
        termsVersion: 'v1',
        termsUrl: null,
        privacyUrl: null,
        changeSummary: null,
      }
    )

    const termsDuplicate = await captureRejection(() =>
      admittingService.register({
        fullName: 'Attacker',
        email: 'gate-owner@test.local',
        password: 'another-password',
        ageConfirmed: true,
        termsAccepted: false,
      })
    )
    assert.instanceOf(termsDuplicate, TermsAcceptanceRequiredException)
    assert.equal(termsDuplicate.code, 'TERMS_ACCEPTANCE_REQUIRED')

    const termsNew = await captureRejection(() =>
      admittingService.register({
        fullName: 'Newcomer',
        email: 'brand-new-2@test.local',
        password: 'another-password',
        ageConfirmed: true,
        termsAccepted: false,
      })
    )
    assert.instanceOf(termsNew, TermsAcceptanceRequiredException)
    assert.equal(termsNew.code, termsDuplicate.code)
    assert.lengthOf(await queuedMailJobs(existing.id, 'duplicate_signup_notice'), 0)
  })

  test('verify_email and duplicate_signup_notice emails render their localized content and action link', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const fake = mail.fake()
    cleanup(() => mail.restore())

    const user = await User.create({
      fullName: 'Recipient',
      email: 'recipient@test.local',
      password: 'secret-password',
    })

    const mailService = await app.container.make(MailService)
    const actionUrl = 'https://agento.test/verify-email/confirm/test-token?signature=test-signature'
    await mailService.deliverForUser(user.id, 'verify_email', { actionUrl })
    await mailService.deliverForUser(user.id, 'duplicate_signup_notice', {})

    const sent = fake.messages.sent()
    assert.lengthOf(sent, 2)
    fake.messages.assertSent({ to: user.email })

    const verifyHtml = String(sent[0].nodeMailerMessage.html ?? '')
    assert.include(verifyHtml, 'Verify your email')
    assert.include(verifyHtml, `href="${actionUrl}"`)
    assert.include(verifyHtml, 'Verify email')

    const duplicateHtml = String(sent[1].nodeMailerMessage.html ?? '')
    assert.include(duplicateHtml, 'Someone tried to sign up with your email')
    assert.include(duplicateHtml, '/dashboard')
    assert.include(duplicateHtml, 'Open dashboard')
    assert.include(duplicateHtml, 'sign in')
    assert.notInclude(duplicateHtml, 'open the verification email')
  })

  test('resend invalidates the previous token and queues a fresh verify_email link', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Resend User',
      email: 'resend@test.local',
      password: 'secret-password',
    })

    const tokenService = await app.container.make(AuthTokenService)
    const verification = await app.container.make(EmailVerificationService)

    const first = await tokenService.issue({
      userId: user.id,
      purpose: 'verify_email',
      ttlMinutes: 1440,
    })

    await verification.resend({ userId: user.id, via: 'dashboard' })

    // The queued resend job is tokenless; the previous token is invalidated
    // only when the job runs and issues a fresh link at send time.
    const rows = await waitForQueuedMailJobs(user.id, 'verify_email')
    assert.lengthOf(rows, 1)
    assert.notInclude(JSON.stringify(rows[0].data), '/verify-email/confirm/')
    assert.notInclude(JSON.stringify(rows[0].data), 'signature=')
    assert.isUndefined(payloadOf(rows[0]).params?.actionUrl)

    const fake = mail.fake()
    cleanup(() => mail.restore())
    const actionUrl = await runQueuedVerifyEmailJob(user.id, fake)
    assert.include(actionUrl, '/verify-email/confirm/')
    assert.include(actionUrl, 'signature=')

    const stale = await captureRejection(() => verification.verify(first.rawToken))
    assert.instanceOf(stale, InvalidAuthTokenException)

    assert.equal(await verification.verify(tokenFromActionUrl(actionUrl)), user.id)

    // Resending for an already-verified user queues nothing more.
    await verification.resend({ userId: user.id, via: 'dashboard' })
    await new Promise((resolve) => setTimeout(resolve, 250))
    assert.lengthOf(await queuedMailJobs(user.id, 'verify_email'), 1)
  })
})
