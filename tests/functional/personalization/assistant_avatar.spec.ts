import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import AssistantProfile from '#models/assistant_profile'
import DeviceService from '#services/account/device_service'
import PersonalizationService from '#services/personalization/personalization_service'
import AssistantStatusService from '#services/personalization/assistant_status_service'
import TwoFactorService from '#services/account/two_factor_service'
import { serializeAvatarPreset } from '#theme/avatar_parts'
import { TOTP } from 'otpauth'

const VALID_AVATAR = serializeAvatarPreset({
  shape: 'drop',
  eyes: 'happy',
  mouth: 'grin',
  accessory: 'bow',
  color: 'peach',
})
const INVALID_AVATAR =
  '{"shape":"hexagon","eyes":"dots","mouth":"smile","accessory":"none","color":"accent"}'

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

async function authSessionFor(user: User): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Avatar Tester',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    locale: 'en',
    ...overrides,
  })
}

test.group('Assistant avatar and status (K025)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: invalid avatar part ids are rejected on PATCH /settings/assistant without persisting', async ({
    assert,
    client,
  }) => {
    const user = await createUser('avatar-invalid@test.local')

    const rejected = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({ assistantName: 'Nope', avatarPreset: INVALID_AVATAR })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)

    // The rejection is a field validation error for `avatarPreset`
    // specifically: Adonis flashes validation errors as
    // `inputErrorsBag` (read by the Inertia middleware into the shared
    // errors prop), asserted via the @adonisjs/session Japa flash
    // macros established in this suite.
    rejected.assertFlashMessage('inputErrorsBag')
    const errorBag = rejected.flashMessage('inputErrorsBag') as Record<string, unknown>
    assert.property(errorBag, 'avatarPreset')
    assert.notProperty(errorBag, 'assistantName')

    const profile = await AssistantProfile.findBy('userId', user.id)
    assert.isNull(profile)
  })

  test('AC1: valid avatar saves and shared assistantSummary reflects it on another page', async ({
    assert,
    client,
  }) => {
    const user = await createUser('avatar-valid@test.local')

    const saved = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({ assistantName: 'Nova', avatarPreset: VALID_AVATAR })
      .withCsrfToken()
      .redirects(0)
    saved.assertStatus(302)

    const profile = await AssistantProfile.findByOrFail('userId', user.id)
    assert.equal(profile.avatarPreset, VALID_AVATAR)
    assert.equal(profile.assistantName, 'Nova')

    // Another dashboard page reads the shared summary fresh from the DB.
    const dashboard = await client
      .get('/dashboard')
      .withSession(await authSessionFor(user))
      .withInertia()
    dashboard.assertStatus(200)
    assert.deepEqual(dashboard.inertiaProps.assistantSummary, {
      name: 'Nova',
      avatarPreset: VALID_AVATAR,
      status: { state: 'idle', taskTitle: null },
    })

    // Shared messages carry the status/builder labels (never raw keys).
    assert.equal(dashboard.inertiaProps.messages['common.assistant.status.idle'], 'Idle')
    assert.equal(dashboard.inertiaProps.messages['common.assistant.builder.random'], 'Random')
    assert.equal(
      dashboard.inertiaProps.messages['common.assistant.builder.color.accent'],
      'Match theme accent'
    )
  })

  test('AC2: AssistantStatusService follows K023 pause semantics incl. expired pause', async ({
    assert,
  }) => {
    const statuses = await app.container.make(AssistantStatusService)
    const now = DateTime.now()

    assert.deepEqual(statuses.forUser({ status: 'active', pausedUntil: null }), {
      state: 'idle',
      taskTitle: null,
    })
    assert.deepEqual(statuses.forUser({ status: 'paused', pausedUntil: now.plus({ hours: 1 }) }), {
      state: 'paused',
      taskTitle: null,
    })
    assert.deepEqual(statuses.forUser({ status: 'paused', pausedUntil: null }), {
      state: 'paused',
      taskTitle: null,
    })
    // Expired timed pause already reads as resumed (ACC-13).
    assert.deepEqual(statuses.forUser({ status: 'paused', pausedUntil: now.minus({ hours: 1 }) }), {
      state: 'idle',
      taskTitle: null,
    })
  })

  test('AC2: shared summary reports paused, and an expired pause resolves to idle', async ({
    assert,
    client,
  }) => {
    const paused = await createUser('avatar-paused@test.local', {
      status: 'paused',
      pausedUntil: DateTime.now().plus({ hours: 2 }),
    })

    const page = await client
      .get('/dashboard')
      .withSession(await authSessionFor(paused))
      .withInertia()
    page.assertStatus(200)
    assert.deepEqual(page.inertiaProps.assistantSummary.status, {
      state: 'paused',
      taskTitle: null,
    })

    const expired = await createUser('avatar-expired@test.local', {
      status: 'paused',
      pausedUntil: DateTime.now().minus({ hours: 1 }),
    })
    const resolved = await client
      .get('/dashboard')
      .withSession(await authSessionFor(expired))
      .withInertia()
    resolved.assertStatus(200)
    assert.equal(resolved.inertiaProps.assistantSummary.status.state, 'idle')
    await expired.refresh()
    assert.equal(expired.status, 'active')
  })

  test('AC1/AC4: admin defaults PATCH validates avatar ids and new users inherit the default avatar', async ({
    assert,
    client,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('avatar-admin@test.local', { role: 'instance_admin' })
    await enableTwoFactor(admin)

    const rejected = await client
      .patch('/admin/assistant-presets/defaults')
      .withSession(await authSessionFor(admin))
      .form({
        defaultName: 'Nova',
        defaultPersonalityPresetId: '',
        defaultStylePresetId: '',
        defaultAvatarPreset: INVALID_AVATAR,
        allowCustomDescription: 'true',
        maxCustomDescriptionLength: '500',
      })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)
    const defaultsAfterReject = await service.getDefaults()
    assert.equal(defaultsAfterReject.defaultAvatarPreset, '')

    const accepted = await client
      .patch('/admin/assistant-presets/defaults')
      .withSession(await authSessionFor(admin))
      .form({
        defaultName: 'Nova',
        defaultPersonalityPresetId: '',
        defaultStylePresetId: '',
        defaultAvatarPreset: VALID_AVATAR,
        allowCustomDescription: 'true',
        maxCustomDescriptionLength: '500',
      })
      .withCsrfToken()
      .redirects(0)
    accepted.assertStatus(302)
    const defaultsAfterAccept = await service.getDefaults()
    assert.equal(defaultsAfterAccept.defaultAvatarPreset, VALID_AVATAR)

    // Registration provisions through this same path (K024): a new user
    // created now receives the saved admin default avatar automatically.
    const newUser = await createUser('brand-new-avatar@test.local')
    const profile = await service.getOrProvisionProfile(newUser.id)
    assert.equal(profile.avatarPreset, VALID_AVATAR)
  })

  test('K027-AC3/AC4: settings pages receive assistantSummary (preset + name) for a signed-in user', async ({
    assert,
    client,
  }) => {
    const user = await createUser('avatar-settings-shell@test.local')

    const saved = await client
      .patch('/settings/assistant')
      .withSession(await authSessionFor(user))
      .form({ assistantName: 'Nova', avatarPreset: VALID_AVATAR })
      .withCsrfToken()
      .redirects(0)
    saved.assertStatus(302)

    // The settings shell (step 3) and rail (step 4) render from this
    // shared prop, so a settings page must carry it fresh from the DB.
    const settings = await client
      .get('/settings/account')
      .withSession(await authSessionFor(user))
      .withInertia()
    settings.assertStatus(200)
    assert.deepEqual(settings.inertiaProps.assistantSummary, {
      name: 'Nova',
      avatarPreset: VALID_AVATAR,
      status: { state: 'idle', taskTitle: null },
    })
    // The shell's avatar label resolves from the shared common namespace.
    assert.isString(settings.inertiaProps.messages['common.assistant.avatar.label'])
    assert.notEqual(
      settings.inertiaProps.messages['common.assistant.avatar.label'],
      'common.assistant.avatar.label'
    )
  })

  test('AC2: guests receive no assistantSummary and the login page still renders', async ({
    assert,
    client,
  }) => {
    const page = await client.get('/login').withInertia()
    page.assertStatus(200)
    assert.isUndefined(page.inertiaProps.assistantSummary)
  })
})
