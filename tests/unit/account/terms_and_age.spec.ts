import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import TermsAcceptance from '#models/terms_acceptance'
import AccountService from '#services/account/account_service'
import LegalSettingsService from '#services/settings/legal_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import TermsAcceptanceRepository from '#repositories/account/terms_acceptance_repository'
import AgeConfirmationRequiredException from '#exceptions/account/age_confirmation_required_exception'
import TermsAcceptanceRequiredException from '#exceptions/account/terms_acceptance_required_exception'

async function captureRejection(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn()
  } catch (error: any) {
    return error
  }
  throw new Error('Expected operation to reject, but it succeeded')
}

test.group('Sign-up age confirmation and terms acceptance (K015)', (group) => {
  group.tap((t) => t.timeout(15_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: AccountService.register rejects when ageConfirmed is false and creates no user', async ({
    assert,
  }) => {
    const service = await app.container.make(AccountService)

    const caught = await captureRejection(() =>
      service.register({
        fullName: 'Too Young',
        email: 'too-young@test.local',
        password: 'secret-password',
        ageConfirmed: false,
      })
    )

    assert.instanceOf(caught, AgeConfirmationRequiredException)
    assert.equal(caught.code, 'AGE_CONFIRMATION_REQUIRED')
    assert.equal(caught.status, 422)
    assert.isNull(await User.query().where('email', 'too-young@test.local').first())
  })

  test('AC1: LegalSettingsService defaults minimumAge to 18 with terms disabled', async ({
    assert,
  }) => {
    const legal = await app.container.make(LegalSettingsService)

    assert.deepEqual(await legal.getSettings(), {
      minimumAge: 18,
      requireTerms: false,
      termsVersion: null,
      termsUrl: null,
      privacyUrl: null,
      changeSummary: null,
    })
  })

  test('AC1: LegalSettingsService persists custom settings and logs settings.legal_updated', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'legal-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const legal = await app.container.make(LegalSettingsService)

    await legal.saveSettings(
      { userId: admin.id, via: 'admin' },
      {
        minimumAge: 21,
        requireTerms: true,
        termsVersion: '2026-01',
        termsUrl: 'https://example.com/terms',
        privacyUrl: 'https://example.com/privacy',
        changeSummary: { ar: 'Arabic change summary', en: 'Change summary' },
      }
    )

    assert.deepEqual(await legal.getSettings(), {
      minimumAge: 21,
      requireTerms: true,
      termsVersion: '2026-01',
      termsUrl: 'https://example.com/terms',
      privacyUrl: 'https://example.com/privacy',
      changeSummary: { ar: 'Arabic change summary', en: 'Change summary' },
    })

    const logs = await ActivityLog.query().where('user_id', admin.id)
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].action, 'settings.legal_updated')
    assert.deepEqual(logs[0].params, {
      minimumAge: 21,
      requireTerms: true,
      termsVersion: '2026-01',
    })
  })

  test('AC1: saveSettings rejects a missing termsVersion when requireTerms is true', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'legal-version-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const legal = await app.container.make(LegalSettingsService)

    const caught = await captureRejection(() =>
      legal.saveSettings(
        { userId: admin.id, via: 'admin' },
        {
          minimumAge: 18,
          requireTerms: true,
          termsVersion: null,
          termsUrl: null,
          privacyUrl: null,
          changeSummary: null,
        }
      )
    )

    const messages = (caught?.messages ?? []) as Array<{ field?: string }>
    assert.isTrue(messages.some((entry) => entry.field === 'termsVersion'))
    assert.deepEqual(await legal.getSettings(), {
      minimumAge: 18,
      requireTerms: false,
      termsVersion: null,
      termsUrl: null,
      privacyUrl: null,
      changeSummary: null,
    })
  })

  test('K015-R2: saveSettings rejects schemeless terms URLs', async ({ assert }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'legal-url-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const legal = await app.container.make(LegalSettingsService)

    const caught = await captureRejection(() =>
      legal.saveSettings(
        { userId: admin.id, via: 'admin' },
        {
          minimumAge: 18,
          requireTerms: false,
          termsVersion: null,
          termsUrl: 'example.com/terms',
          privacyUrl: 'https://example.com/privacy',
          changeSummary: null,
        }
      )
    )

    const messages = (caught?.messages ?? []) as Array<{ field?: string; rule?: string }>
    assert.isTrue(messages.some((entry) => entry.field === 'termsUrl' && entry.rule === 'url'))
    assert.deepEqual(await legal.getSettings(), {
      minimumAge: 18,
      requireTerms: false,
      termsVersion: null,
      termsUrl: null,
      privacyUrl: null,
      changeSummary: null,
    })
  })

  test('AC2: with requireTerms disabled (default), sign-up succeeds and writes no terms_acceptances row', async ({
    assert,
  }) => {
    const service = await app.container.make(AccountService)

    const registered = await service.register({
      fullName: 'No Terms User',
      email: 'no-terms@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')
    const user = registered.user

    assert.equal(user.role, 'instance_admin')
    assert.lengthOf(await TermsAcceptance.query(), 0)
  })

  test('AC3: with requireTerms enabled, sign-up rejects without termsAccepted and records acceptance when accepted', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'terms-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })

    const legal = await app.container.make(LegalSettingsService)
    await legal.saveSettings(
      { userId: admin.id, via: 'admin' },
      {
        minimumAge: 18,
        requireTerms: true,
        termsVersion: '2026-01',
        termsUrl: 'https://example.com/terms',
        privacyUrl: null,
        changeSummary: null,
      }
    )

    const registrationSettings = await app.container.make(RegistrationSettingsService)
    await registrationSettings.setOpen({ userId: admin.id, via: 'admin' }, true)

    const service = await app.container.make(AccountService)
    const caught = await captureRejection(() =>
      service.register({
        fullName: 'Declining User',
        email: 'declining@test.local',
        password: 'secret-password',
        ageConfirmed: true,
      })
    )
    assert.instanceOf(caught, TermsAcceptanceRequiredException)
    assert.equal(caught.code, 'TERMS_ACCEPTANCE_REQUIRED')
    assert.isNull(await User.query().where('email', 'declining@test.local').first())
    assert.lengthOf(await TermsAcceptance.query().where('terms_version', '2026-01'), 0)

    const registered = await service.register({
      fullName: 'Accepting User',
      email: 'accepting@test.local',
      password: 'secret-password',
      ageConfirmed: true,
      termsAccepted: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')
    const user = registered.user

    const rows = await TermsAcceptance.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].termsVersion, '2026-01')
    assert.isTrue(rows[0].acceptedAt.isValid)
  })

  test('repository isolation: TermsAcceptanceRepository scoped by forUser never returns another user acceptance', async ({
    assert,
  }) => {
    const first = await User.create({
      fullName: 'First User',
      email: 'repo-first@test.local',
      password: 'secret-password',
    })
    const second = await User.create({
      fullName: 'Second User',
      email: 'repo-second@test.local',
      password: 'secret-password',
    })

    const repository = await app.container.make(TermsAcceptanceRepository)
    await repository.recordAcceptance(first.id, '2026-01')

    assert.isTrue(await repository.hasAcceptedVersion(first.id, '2026-01'))
    assert.isFalse(await repository.hasAcceptedVersion(second.id, '2026-01'))
    assert.isFalse(await repository.hasAcceptedVersion(first.id, '2026-06'))

    const firstRows = await repository.listForUser(first.id)
    assert.lengthOf(firstRows, 1)
    assert.equal(firstRows[0].termsVersion, '2026-01')

    const secondRows = await repository.listForUser(second.id)
    assert.lengthOf(secondRows, 0)
  })
})
