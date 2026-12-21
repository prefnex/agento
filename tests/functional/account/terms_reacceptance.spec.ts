import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import ActivityLog from '#models/activity_log'
import TermsAcceptance from '#models/terms_acceptance'
import LegalSettingsService from '#services/settings/legal_settings_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import TermsAcceptanceRepository from '#repositories/account/terms_acceptance_repository'

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Terms re-acceptance over HTTP (K015)', (group) => {
  group.tap((t) => t.timeout(15_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: POST /signup without ageConfirmed fails validation and GET /signup passes legal defaults', async ({
    assert,
    client,
  }) => {
    const signupPage = await client.get('/signup').withInertia()
    signupPage.assertStatus(200)
    signupPage.assertInertiaComponent('auth/signup')
    assert.deepEqual(signupPage.inertiaProps.legal, {
      minimumAge: 18,
      requireTerms: false,
      termsUrl: null,
      privacyUrl: null,
    })

    const response = await client
      .post('/signup')
      .form({
        fullName: 'No Age User',
        email: 'no-age@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    assert.include(Object.keys(response.flashMessage('inputErrorsBag') ?? {}), 'ageConfirmed')
    assert.isNull(await User.query().where('email', 'no-age@test.local').first())
  })

  test('AC2: with requireTerms enabled, POST /signup needs termsAccepted and records the acceptance', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'http-terms-admin@test.local',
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
        privacyUrl: 'https://example.com/privacy',
        changeSummary: null,
      }
    )

    const registrationSettings = await app.container.make(RegistrationSettingsService)
    await registrationSettings.setOpen({ userId: admin.id, via: 'admin' }, true)

    const signupPage = await client.get('/signup').withInertia()
    signupPage.assertStatus(200)
    assert.deepEqual(signupPage.inertiaProps.legal, {
      minimumAge: 18,
      requireTerms: true,
      termsUrl: 'https://example.com/terms',
      privacyUrl: 'https://example.com/privacy',
    })

    const rejected = await client
      .post('/signup')
      .form({
        fullName: 'No Terms User',
        email: 'http-declining@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    rejected.assertStatus(302)
    assert.include(Object.keys(rejected.flashMessage('inputErrorsBag') ?? {}), 'termsAccepted')
    assert.isNull(await User.query().where('email', 'http-declining@test.local').first())

    const accepted = await client
      .post('/signup')
      .form({
        fullName: 'Accepting User',
        email: 'http-accepting@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
        termsAccepted: true,
      })
      .withCsrfToken()
      .redirects(0)

    accepted.assertStatus(302)
    accepted.assertHeader('location', '/dashboard')

    const user = await User.findByOrFail('email', 'http-accepting@test.local')
    accepted.assertSession('auth_web', user.id)

    const rows = await TermsAcceptance.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].termsVersion, '2026-01')
  })

  test('AC4: bumping termsVersion redirects the dashboard to /terms/accept until re-accepted', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'reaccept-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const user = await User.create({
      fullName: 'Returning User',
      email: 'returning@test.local',
      password: 'secret-password',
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

    const repository = await app.container.make(TermsAcceptanceRepository)
    await repository.recordAcceptance(user.id, '2026-01')

    const dashboard = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    dashboard.assertStatus(200)
    dashboard.assertInertiaComponent('chats/index')

    const acceptPageWhenCurrent = await client
      .get('/terms/accept')
      .withSession(await authSessionFor(user))
      .redirects(0)
    acceptPageWhenCurrent.assertStatus(302)
    acceptPageWhenCurrent.assertHeader('location', '/dashboard')

    await legal.saveSettings(
      { userId: admin.id, via: 'admin' },
      {
        minimumAge: 18,
        requireTerms: true,
        termsVersion: '2026-06',
        termsUrl: 'https://example.com/terms',
        privacyUrl: 'https://example.com/privacy',
        changeSummary: { ar: 'Arabic new version summary', en: 'New version summary' },
      }
    )

    const blocked = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .redirects(0)
    blocked.assertStatus(302)
    blocked.assertHeader('location', '/terms/accept')

    const acceptPage = await client
      .get('/terms/accept')
      .withSession(await authSessionFor(user))
      .withInertia()
    acceptPage.assertStatus(200)
    acceptPage.assertInertiaComponent('auth/accept_terms')
    assert.deepEqual(acceptPage.inertiaProps.legal, {
      termsVersion: '2026-06',
      termsUrl: 'https://example.com/terms',
      privacyUrl: 'https://example.com/privacy',
      changeSummary: 'New version summary',
    })

    const accepted = await client
      .post('/terms/accept')
      .withSession(await authSessionFor(user))
      .withCsrfToken()
      .redirects(0)
    accepted.assertStatus(302)
    accepted.assertHeader('location', '/dashboard')

    const rows = await TermsAcceptance.query().where('user_id', user.id)
    assert.lengthOf(rows, 2)
    assert.isTrue(rows.some((row) => row.termsVersion === '2026-06'))

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'account.terms_accepted')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { termsVersion: '2026-06' })

    const restored = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    restored.assertStatus(200)
    restored.assertInertiaComponent('chats/index')
  })

  test('K015-R4: GET /terms/accept for an Arabic-locale user renders RTL with the Arabic change summary', async ({
    assert,
    client,
  }) => {
    const admin = await User.create({
      fullName: 'Instance Admin',
      email: 'reaccept-ar-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const user = await User.create({
      fullName: 'Arabic User',
      email: 'arabic-terms@test.local',
      password: 'secret-password',
      locale: 'ar',
    })

    // Distinct ASCII placeholders for the localized summaries: the local
    // WIN1252 test database cannot store Arabic bytes in JSONB, and distinct
    // values still prove the Arabic branch is selected.
    const arabicSummary = 'Arabic version summary'
    const englishSummary = 'English version summary'

    const legal = await app.container.make(LegalSettingsService)
    await legal.saveSettings(
      { userId: admin.id, via: 'admin' },
      {
        minimumAge: 18,
        requireTerms: true,
        termsVersion: '2026-06',
        termsUrl: 'https://example.com/terms',
        privacyUrl: null,
        changeSummary: { ar: arabicSummary, en: englishSummary },
      }
    )

    const page = await client.get('/terms/accept').withSession(await authSessionFor(user))
    page.assertStatus(200)
    assert.include(page.text(), '<html lang="ar" dir="rtl"')

    const acceptPage = await client
      .get('/terms/accept')
      .withSession(await authSessionFor(user))
      .withInertia()
    acceptPage.assertStatus(200)
    acceptPage.assertInertiaComponent('auth/accept_terms')
    assert.equal(acceptPage.inertiaProps.legal.termsVersion, '2026-06')
    assert.equal(acceptPage.inertiaProps.legal.changeSummary, arabicSummary)
  })

  test('AC5: ui/checkbox.tsx uses Base UI, semantic tokens, logical properties and aria-invalid', async ({
    assert,
  }) => {
    const checkbox = await readFile(app.makePath('inertia/components/ui/checkbox.tsx'), 'utf8')
    const signup = await readFile(app.makePath('inertia/pages/auth/signup.tsx'), 'utf8')

    assert.include(checkbox, '@base-ui/react/checkbox')
    assert.include(checkbox, 'data-slot="checkbox"')
    assert.include(checkbox, 'rounded-xs')
    assert.include(checkbox, 'data-checked:bg-primary')
    assert.include(checkbox, 'focus-visible:ring-2')
    assert.include(checkbox, 'aria-invalid:')
    assert.isFalse(/#[0-9a-fA-F]{3,8}\b/.test(checkbox), 'checkbox uses a raw color')
    assert.isFalse(/(^|[\s"'])(ml|mr|pl|pr|left|right)-/.test(checkbox), 'checkbox is not RTL-safe')
    assert.isFalse(/rounded-\[/.test(checkbox), 'checkbox uses an arbitrary radius')

    assert.include(signup, 'id="ageConfirmed"')
    assert.include(signup, 'name="ageConfirmed"')
    assert.include(signup, "aria-invalid={errors.ageConfirmed ? 'true' : 'false'}")
    assert.include(
      signup,
      "aria-describedby={errors.ageConfirmed ? 'ageConfirmed-error' : undefined}"
    )
  })
})
