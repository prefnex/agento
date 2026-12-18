import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import encryption from '@adonisjs/core/services/encryption'
import { createHash } from 'node:crypto'
import { DateTime } from 'luxon'
import { TOTP } from 'otpauth'
import User from '#models/user'
import RecoveryCode from '#models/recovery_code'
import ActivityLog from '#models/activity_log'
import TwoFactorService from '#services/account/two_factor_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import MailSettingsService from '#services/settings/mail_settings_service'
import TotpRepository from '#repositories/account/totp_repository'
import RecoveryCodeRepository from '#repositories/account/recovery_code_repository'
import ReauthService, { REAUTH_WINDOW_MS } from '#services/account/reauth_service'
import InvalidTwoFactorCodeException from '#exceptions/account/invalid_two_factor_code_exception'
import TwoFactorMandatoryException from '#exceptions/account/two_factor_mandatory_exception'
import TwoFactorNotEnabledException from '#exceptions/account/two_factor_not_enabled_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'

const CONFIGURED_MAIL_ENV = {
  transport: 'resend',
  fromName: 'Agento',
  fromAddress: 'no-reply@agento.test',
  secret: 're_test_key',
}

const PASSWORD = 'secret-password'

async function captureRejection(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn()
  } catch (error: any) {
    return error
  }
  throw new Error('Expected operation to reject, but it succeeded')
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
    const delay = Promise.withResolvers<void>()
    setTimeout(delay.resolve, 50)
    await delay.promise
  }
  throw new Error(`Timed out waiting for ${count} queued "${messageKey}" job(s) for user ${userId}`)
}

function actorFor(userId: string) {
  return { userId, via: 'dashboard' as const }
}

async function enableTwoFactor(
  service: TwoFactorService,
  user: User
): Promise<{ manualSecret: string; recoveryCodes: string[] }> {
  const setup = await service.beginSetup(actorFor(user.id), Date.now())
  const code = TOTP.generate({ secret: setup.manualSecret })
  const confirmed = await service.confirmSetup(
    actorFor(user.id),
    code,
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
  return { manualSecret: setup.manualSecret, recoveryCodes: confirmed.recoveryCodes }
}

test.group('Two-factor service (K020)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    const mailSettings = await app.container.make(MailSettingsService)
    mailSettings.clearCache()
    try {
      const queue = (await app.container.make('queue')) as any
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Queue may never have been used in this test.
    }
  })

  test('AC2/AC3: setup encrypts the secret, stores only hashed recovery codes, logs, and queues a tokenless security notice', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())

    const user = await User.create({
      fullName: 'Two Factor User',
      email: 'two-factor@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const totps = await app.container.make(TotpRepository)
    const recoveryCodesRepo = await app.container.make(RecoveryCodeRepository)

    const setup = await service.beginSetup(actorFor(user.id), Date.now())
    assert.include(setup.otpauthUri, 'otpauth://totp/')
    assert.include(setup.otpauthUri, encodeURIComponent(user.email))
    assert.include(setup.qrSvg, '<svg')
    assert.isString(setup.manualSecret)
    assert.notInclude(setup.encryptedPendingSecret, setup.manualSecret)

    // A wrong confirmation code enables nothing (IAM-07).
    const goodCode = TOTP.generate({ secret: setup.manualSecret })
    const wrongCode = goodCode === '000000' ? '111111' : '000000'
    const wrong = await captureRejection(() =>
      service.confirmSetup(
        actorFor(user.id),
        wrongCode,
        setup.encryptedPendingSecret,
        Date.now(),
        Date.now() + 15 * 60_000
      )
    )
    assert.instanceOf(wrong, InvalidTwoFactorCodeException)
    assert.isFalse(await service.isEnabled(user.id))

    const confirmed = await service.confirmSetup(
      actorFor(user.id),
      goodCode,
      setup.encryptedPendingSecret,
      Date.now(),
      Date.now() + 15 * 60_000
    )
    assert.lengthOf(confirmed.recoveryCodes, 10)

    // IAM-07: the stored secret is APP_KEY-encrypted, never the plain base32.
    const row = await totps.findByUserId(user.id)
    assert.isNotNull(row)
    const stored = row!.secretEncrypted.toString('utf8')
    assert.notInclude(stored, setup.manualSecret)
    const decrypted = encryption.decrypt<string>(stored, 'user_totp.secret')
    assert.equal(decrypted, setup.manualSecret)
    // K020-Q1: the confirmation step is recorded as already used.
    assert.isNotNull(row!.lastUsedStep)

    // ACC-08: recovery codes are stored as SHA-256 hashes only (SCR-05).
    assert.equal(await recoveryCodesRepo.countRemaining(user.id), 10)
    const plain = confirmed.recoveryCodes[0]
    const expectedHash = createHash('sha256').update(plain.replaceAll('-', '')).digest()
    const byHash = await RecoveryCode.query()
      .where('user_id', user.id)
      .where('code_hash', expectedHash)
      .first()
    assert.isNotNull(byHash)

    // P018 + EML-07: logged and a security notice queued, with no secret
    // or recovery code inside the queued (Redis-backed) payload.
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.totp_enabled')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].result, 'success')

    const notices = await waitForQueuedMailJobs(user.id, 'security_notice')
    assert.lengthOf(notices, 1)
    const payload = JSON.stringify(notices[0].data)
    assert.notInclude(payload, setup.manualSecret)
    for (const code of confirmed.recoveryCodes) {
      assert.notInclude(payload, code)
    }
  })

  test('AC2: a TOTP code works once — replaying the same step or an older step is rejected (IAM-07)', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Replay User',
      email: 'replay@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const { manualSecret } = await enableTwoFactor(service, user)

    // K020-Q1: setup consumed its step, so the confirming code itself is
    // already spent; the next step's code is the first usable login code.
    const totps = await app.container.make(TotpRepository)
    const row = await totps.findByUserId(user.id)
    assert.isNotNull(row)
    const consumedStep = Number(row!.lastUsedStep)
    const confirmCode = TOTP.generate({ secret: manualSecret, timestamp: consumedStep * 30_000 })
    const nextCode = TOTP.generate({
      secret: manualSecret,
      timestamp: (consumedStep + 1) * 30_000,
    })

    await service.verifyChallenge(user.id, nextCode)

    const replayCurrent = await captureRejection(() => service.verifyChallenge(user.id, nextCode))
    assert.instanceOf(replayCurrent, InvalidTwoFactorCodeException)

    const replayConfirm = await captureRejection(() =>
      service.verifyChallenge(user.id, confirmCode)
    )
    assert.instanceOf(replayConfirm, InvalidTwoFactorCodeException)

    // A garbage code is rejected the same way.
    const garbage = await captureRejection(() => service.verifyChallenge(user.id, 'not-a-code'))
    assert.instanceOf(garbage, InvalidTwoFactorCodeException)
  })

  test('AC3: a recovery code completes the challenge once, is consumed atomically, and is logged', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Recovery User',
      email: 'recovery-user@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const recoveryCodesRepo = await app.container.make(RecoveryCodeRepository)
    const { recoveryCodes } = await enableTwoFactor(service, user)

    await service.verifyChallenge(user.id, recoveryCodes[0].toLowerCase())
    assert.equal(await recoveryCodesRepo.countRemaining(user.id), 9)

    const secondUse = await captureRejection(() =>
      service.verifyChallenge(user.id, recoveryCodes[0])
    )
    assert.instanceOf(secondUse, InvalidTwoFactorCodeException)
    assert.equal(await recoveryCodesRepo.countRemaining(user.id), 9)

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.recovery_code_used')
    assert.lengthOf(logs, 1)
  })

  test("Security: another user cannot spend this user's code or recovery code, and repositories never leak rows across users", async ({
    assert,
  }) => {
    const owner = await User.create({
      fullName: 'Owner User',
      email: 'owner@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const other = await User.create({
      fullName: 'Other User',
      email: 'other@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const totps = await app.container.make(TotpRepository)
    const recoveryCodesRepo = await app.container.make(RecoveryCodeRepository)
    const { manualSecret, recoveryCodes } = await enableTwoFactor(service, owner)

    const foreignCode = await captureRejection(() =>
      service.verifyChallenge(other.id, TOTP.generate({ secret: manualSecret }))
    )
    assert.instanceOf(foreignCode, InvalidTwoFactorCodeException)

    const foreignRecovery = await captureRejection(() =>
      service.verifyChallenge(other.id, recoveryCodes[0])
    )
    assert.instanceOf(foreignRecovery, InvalidTwoFactorCodeException)

    assert.isNull(await totps.findByUserId(other.id))
    assert.equal(await recoveryCodesRepo.countRemaining(other.id), 0)
    assert.isTrue(await service.isEnabled(owner.id))
    assert.isFalse(await service.isEnabled(other.id))
  })

  test('AC4/AC5: mandatory accounts cannot disable 2FA; regeneration replaces codes; disabling clears everything and logs', async ({
    assert,
    cleanup,
  }) => {
    const settingsService = await app.container.make(MailSettingsService)
    const restoreEnv = settingsService.setEnvReaderForTesting(() => CONFIGURED_MAIL_ENV)
    cleanup(restoreEnv)
    cleanup(() => settingsService.clearCache())
    const securitySettings = await app.container.make(SecuritySettingsService)

    const admin = await User.create({
      fullName: 'Admin User',
      email: 'admin-2fa@test.local',
      password: PASSWORD,
      role: 'instance_admin',
      emailVerifiedAt: DateTime.now(),
    })
    const regular = await User.create({
      fullName: 'Regular User',
      email: 'regular-2fa@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const codes = await app.container.make(RecoveryCodeRepository)

    await enableTwoFactor(service, admin)
    await enableTwoFactor(service, regular)

    // ACC-08: instance admins can never disable 2FA.
    const adminDisable = await captureRejection(() =>
      service.disable(actorFor(admin.id), Date.now())
    )
    assert.instanceOf(adminDisable, TwoFactorMandatoryException)
    assert.isTrue(await service.isEnabled(admin.id))

    // ACC-08: instance-wide mandatory setting locks regular users too.
    await securitySettings.save(actorFor(admin.id), { requireTwoFactorForAll: true })
    const lockedDisable = await captureRejection(() =>
      service.disable(actorFor(regular.id), Date.now())
    )
    assert.instanceOf(lockedDisable, TwoFactorMandatoryException)

    // Regeneration replaces the whole set: old codes die, new ones work,
    // and a fresh security alert is queued with no plain codes inside.
    const regenerated = await service.regenerateRecoveryCodes(actorFor(regular.id), Date.now())
    assert.lengthOf(regenerated.recoveryCodes, 10)
    assert.equal(await codes.countRemaining(regular.id), 10)
    const regenLogs = await ActivityLog.query()
      .where('user_id', regular.id)
      .where('action', 'account.recovery_codes_regenerated')
    assert.lengthOf(regenLogs, 1)

    const regenNotices = await waitForQueuedMailJobs(regular.id, 'security_notice', 2)
    assert.lengthOf(regenNotices, 2)
    const regenPayload = JSON.stringify(regenNotices[1].data)
    for (const code of regenerated.recoveryCodes) {
      assert.notInclude(regenPayload, code)
    }

    // Setting off again lets a regular user disable; rows and codes go.
    await securitySettings.save(actorFor(admin.id), { requireTwoFactorForAll: false })
    await service.disable(actorFor(regular.id), Date.now())
    assert.isFalse(await service.isEnabled(regular.id))
    assert.equal(await codes.countRemaining(regular.id), 0)

    // EML-07: disabling queued its own alert too (enable + regenerate + disable).
    const disableNotices = await waitForQueuedMailJobs(regular.id, 'security_notice', 3)
    assert.lengthOf(disableNotices, 3)

    const disableLogs = await ActivityLog.query()
      .where('user_id', regular.id)
      .where('action', 'account.totp_disabled')
    assert.lengthOf(disableLogs, 1)

    // Back-compat (K020-R8): a pre-amendment row without the admins key
    // normalizes to the mandate staying on for admins.
    const instanceSettings = await app.container.make(InstanceSettingRepository)
    await instanceSettings.upsert({
      key: 'security',
      value: { requireTwoFactorForAll: true },
      secretValueEncrypted: null,
    })
    const legacySettings = await securitySettings.getSettings()
    assert.isTrue(legacySettings.requireTwoFactorForAdmins)
    assert.isTrue(await securitySettings.isMandatoryForRole('instance_admin'))

    // Back-compat (K020-R8): saving without the admins field preserves
    // the stored value instead of resetting it to the default.
    await securitySettings.save(actorFor(admin.id), {
      requireTwoFactorForAll: false,
      requireTwoFactorForAdmins: false,
    })
    await securitySettings.save(actorFor(admin.id), { requireTwoFactorForAll: true })
    const preservedSettings = await securitySettings.getSettings()
    assert.isFalse(preservedSettings.requireTwoFactorForAdmins)
    await securitySettings.save(actorFor(admin.id), {
      requireTwoFactorForAll: false,
      requireTwoFactorForAdmins: false,
    })

    // ACC-08 as amended (2026-12-18): the super admin can make the admin
    // mandate optional; with it off, an admin may disable 2FA like anyone.
    await securitySettings.save(actorFor(admin.id), {
      requireTwoFactorForAll: false,
      requireTwoFactorForAdmins: false,
    })
    assert.isFalse(await securitySettings.isMandatoryForRole('instance_admin'))
    await service.disable(actorFor(admin.id), Date.now())
    assert.isFalse(await service.isEnabled(admin.id))

    // Disabling again is a domain error, not a silent no-op.
    const again = await captureRejection(() => service.disable(actorFor(regular.id), Date.now()))
    assert.instanceOf(again, TwoFactorNotEnabledException)
  })

  test('IAM-14: setup, regeneration, and disable all require a fresh re-auth window', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Stale Window User',
      email: 'stale-window@test.local',
      password: PASSWORD,
      emailVerifiedAt: DateTime.now(),
    })
    const service = await app.container.make(TwoFactorService)
    const reauth = await app.container.make(ReauthService)
    const staleAt = Date.now() - REAUTH_WINDOW_MS - 1

    const staleBegin = await captureRejection(() => service.beginSetup(actorFor(user.id), staleAt))
    assert.instanceOf(staleBegin, ReauthRequiredException)

    await enableTwoFactor(service, user)

    const staleRegen = await captureRejection(() =>
      service.regenerateRecoveryCodes(actorFor(user.id), staleAt)
    )
    assert.instanceOf(staleRegen, ReauthRequiredException)

    const staleDisable = await captureRejection(() => service.disable(actorFor(user.id), staleAt))
    assert.instanceOf(staleDisable, ReauthRequiredException)

    // K020-R1: confirming setup is an enablement, so it needs the fresh
    // window too — and the pending secret itself expires with it.
    const pendingSetup = await service.beginSetup(actorFor(user.id), Date.now())
    const pendingCode = TOTP.generate({ secret: pendingSetup.manualSecret })
    const staleConfirm = await captureRejection(() =>
      service.confirmSetup(
        actorFor(user.id),
        pendingCode,
        pendingSetup.encryptedPendingSecret,
        staleAt,
        Date.now() + 15 * 60_000
      )
    )
    assert.instanceOf(staleConfirm, ReauthRequiredException)

    const expiredConfirm = await captureRejection(() =>
      service.confirmSetup(
        actorFor(user.id),
        pendingCode,
        pendingSetup.encryptedPendingSecret,
        Date.now(),
        Date.now() - 1
      )
    )
    assert.instanceOf(expiredConfirm, InvalidTwoFactorCodeException)

    // The same operations pass inside the window.
    const setup = await service.beginSetup(actorFor(user.id), Date.now())
    assert.include(setup.otpauthUri, 'otpauth://totp/')
    assert.isTrue(reauth.isFresh(Date.now()))
  })
})
