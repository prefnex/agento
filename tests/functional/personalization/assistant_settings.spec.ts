import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import AssistantPreset from '#models/assistant_preset'
import AssistantProfile from '#models/assistant_profile'
import DeviceService from '#services/account/device_service'
import PersonalizationService from '#services/personalization/personalization_service'
import TwoFactorService from '#services/account/two_factor_service'
import { TOTP } from 'otpauth'

/** Admins are funnelled to 2FA setup by the mandate (ACC-08); enable it. */
async function enableTwoFactor(user: User): Promise<void> {
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: user.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Assistant Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
    ...overrides,
  })
}

test.group('Assistant settings (K024)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1/AC2: settings overlay renders localized presets and PATCH persists the profile', async ({
    assert,
    client,
  }) => {
    const user = await createUser('assistant-page@test.local')
    const playful = await AssistantPreset.query()
      .where('kind', 'personality')
      .whereRaw("label->>'en' = ?", ['Playful'])
      .firstOrFail()

    const page = await client
      .get('/settings/assistant')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'assistant')
    assert.equal(page.inertiaProps.settingsData.assistant.profile.assistantName, 'Assistant')
    assert.include(
      page.inertiaProps.settingsData.assistant.personalityPresets.map(
        (preset: { label: string }) => preset.label
      ),
      'Serious'
    )
    assert.equal(page.inertiaProps.settingsData.assistant.allowCustomDescription, true)
    assert.equal(page.inertiaProps.settingsData.assistant.maxCustomDescriptionLength, 500)
    // K024-R2: 3 seeded presets + "None" = 4 total choices (segmented branch).
    assert.lengthOf(page.inertiaProps.settingsData.assistant.personalityPresets, 3)

    const response = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({
        assistantName: 'Buddy',
        personalityPresetId: playful.id,
        stylePresetId: '',
        customDescription: 'Keep it sunny.',
      })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)

    const profile = await AssistantProfile.findByOrFail('userId', user.id)
    assert.equal(profile.assistantName, 'Buddy')
    assert.equal(profile.personalityPresetId, playful.id)
    assert.isNull(profile.stylePresetId)
    assert.equal(profile.customDescription, 'Keep it sunny.')
  })

  test('AC2: Arabic locale renders Arabic preset labels', async ({ assert, client }) => {
    const user = await createUser('assistant-ar@test.local', { locale: 'ar' })

    const page = await client
      .get('/settings/assistant')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    assert.include(
      page.inertiaProps.settingsData.assistant.personalityPresets.map(
        (preset: { label: string }) => preset.label
      ),
      'جاد'
    )
  })

  test('AC2: kind mismatch and disabled bounds reject the PATCH without persisting', async ({
    assert,
    client,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('bounds-http-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('bounds-http@test.local')
    await service.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { customDescription: 'original words' }
    )
    await service.updateDefaults(
      { userId: admin.id, via: 'admin' },
      {
        defaultName: 'Assistant',
        defaultPersonalityPresetId: null,
        defaultStylePresetId: null,
        defaultAvatarPreset: '',
        allowCustomDescription: false,
        maxCustomDescriptionLength: 500,
      }
    )

    const style = await AssistantPreset.query().where('kind', 'style').firstOrFail()
    const rejected = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({
        assistantName: 'Nope',
        personalityPresetId: style.id,
        stylePresetId: '',
        customDescription: 'replacement words',
      })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)

    let profile = await AssistantProfile.findByOrFail('userId', user.id)
    assert.equal(profile.assistantName, 'Assistant')
    assert.equal(profile.customDescription, 'original words')

    // A valid preset choice alone still cannot smuggle a new description
    // past the disabled bound.
    const personality = await AssistantPreset.query().where('kind', 'personality').firstOrFail()
    const bounded = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({
        assistantName: 'Assistant',
        personalityPresetId: personality.id,
        stylePresetId: '',
        customDescription: 'another replacement',
      })
      .withCsrfToken()
      .redirects(0)
    bounded.assertStatus(302)

    profile = await AssistantProfile.findByOrFail('userId', user.id)
    assert.equal(profile.customDescription, 'original words')
  })

  test('AC3: non-admin receives 403 on the admin presets routes', async ({ client }) => {
    const user = await createUser('non-admin@test.local')

    const page = await client
      .get('/admin/assistant-presets')
      .withSession(await authSessionFor(user))
    page.assertStatus(403)

    const created = await client
      .post('/admin/assistant-presets')
      .withSession(await authSessionFor(user))
      .form({
        kind: 'personality',
        labelAr: 'جديد',
        labelEn: 'New',
        instructions: 'Nope.',
        enabled: 'true',
      })
      .withCsrfToken()
    created.assertStatus(403)
  })

  test('AC3: admin manages presets and defaults, and the defaults PATCH is not captured by :id', async ({
    assert,
    client,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('presets-admin@test.local', { role: 'instance_admin' })
    await enableTwoFactor(admin)
    const user = await createUser('presets-user@test.local')
    await service.getOrProvisionProfile(user.id)

    const page = await client
      .get('/admin/assistant-presets')
      .withSession(await authSessionFor(admin))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('admin/assistant_presets')
    assert.isAtLeast(page.inertiaProps.presets.length, 7)
    assert.equal(page.inertiaProps.defaults.defaultName, 'Assistant')
    assert.isBoolean(page.inertiaProps.mailConfigured)
    assert.isArray(page.inertiaProps.extensionPages)
    // K024-R1: the admin namespace itself must carry the noPreset string.
    assert.equal(page.inertiaProps.pageMessages['admin.assistantPresets.noPreset'], 'None')
    // K024-R2: 3 enabled personality presets + "None" = 4 total choices.
    assert.lengthOf(
      page.inertiaProps.presets.filter(
        (preset: { kind: string; enabled: boolean }) =>
          preset.kind === 'personality' && preset.enabled
      ),
      3
    )

    const created = await client
      .post('/admin/assistant-presets')
      .withSession(await authSessionFor(admin))
      .form({
        kind: 'style',
        labelAr: 'ودود',
        labelEn: 'Warm',
        instructions: 'Write warmly.',
        enabled: 'true',
        sortOrder: '50',
      })
      .withCsrfToken()
      .redirects(0)
    created.assertStatus(302)

    const warm = await AssistantPreset.query().whereRaw("label->>'en' = ?", ['Warm']).firstOrFail()
    assert.equal(warm.kind, 'style')
    assert.equal(warm.enabled, true)

    const updated = await client
      .patch(`/admin/assistant-presets/${warm.id}`)
      .withSession(await authSessionFor(admin))
      .form({
        kind: 'style',
        labelAr: 'ودود',
        labelEn: 'Warm',
        instructions: 'Write warmly.',
        enabled: 'false',
        sortOrder: '50',
      })
      .withCsrfToken()
      .redirects(0)
    updated.assertStatus(302)
    await warm.refresh()
    assert.equal(warm.enabled, false)

    // K024-R4: kind is immutable — a kind-changing PATCH is rejected.
    const kindChange = await client
      .patch(`/admin/assistant-presets/${warm.id}`)
      .withSession(await authSessionFor(admin))
      .form({
        kind: 'personality',
        labelAr: 'ودود',
        labelEn: 'Warm',
        instructions: 'Write warmly.',
        enabled: 'false',
        sortOrder: '50',
      })
      .withCsrfToken()
      .redirects(0)
    kindChange.assertStatus(302)
    await warm.refresh()
    assert.equal(warm.kind, 'style')

    const defaultsResponse = await client
      .patch('/admin/assistant-presets/defaults')
      .withSession(await authSessionFor(admin))
      .form({
        defaultName: 'Nova',
        defaultPersonalityPresetId: '',
        defaultStylePresetId: '',
        defaultAvatarPreset:
          '{"shape":"round","eyes":"happy","mouth":"grin","accessory":"bow","color":"sky"}',
        allowCustomDescription: 'false',
        maxCustomDescriptionLength: '250',
      })
      .withCsrfToken()
      .redirects(0)
    defaultsResponse.assertStatus(302)

    const defaults = await service.getDefaults()
    assert.equal(defaults.defaultName, 'Nova')
    assert.isNull(defaults.defaultPersonalityPresetId)
    assert.equal(defaults.maxCustomDescriptionLength, 250)
    assert.equal(defaults.allowCustomDescription, false)
    assert.equal(
      defaults.defaultAvatarPreset,
      '{"shape":"round","eyes":"happy","mouth":"grin","accessory":"bow","color":"sky"}'
    )

    const deleted = await client
      .delete(`/admin/assistant-presets/${warm.id}`)
      .withSession(await authSessionFor(admin))
      .withCsrfToken()
      .redirects(0)
    deleted.assertStatus(302)
    assert.isNull(await AssistantPreset.findBy('id', warm.id))
  })

  test('AC2: 4 enabled personality presets (5 choices with None) reach the settings props', async ({
    assert,
    client,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('picker-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('picker-user@test.local')

    await service.createPreset(
      { userId: admin.id, via: 'admin' },
      {
        kind: 'personality',
        label: { ar: 'رابع', en: 'Fourth' },
        instructions: 'A fourth personality preset.',
        enabled: true,
      }
    )

    // 4 presets + "None" = 5 total choices — the ui/select branch (K024-R2).
    const page = await client
      .get('/settings/assistant')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    assert.lengthOf(page.inertiaProps.settingsData.assistant.personalityPresets, 4)
  })

  test('AC2: suspended user receives 403 on GET /settings/assistant', async ({ client }) => {
    const user = await createUser('suspended-assistant@test.local', { status: 'suspended' })

    const page = await client.get('/settings/assistant').withSession(await authSessionFor(user))
    page.assertStatus(403)
  })
})
