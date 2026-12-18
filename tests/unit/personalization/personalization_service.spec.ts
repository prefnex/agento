import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import AssistantPreset from '#models/assistant_preset'
import AssistantProfile from '#models/assistant_profile'
import AccountService from '#services/account/account_service'
import PersonalizationService from '#services/personalization/personalization_service'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import {
  STARTER_PERSONALITY_PRESET_ID,
  STARTER_STYLE_PRESET_ID,
} from '#services/settings/assistant_defaults_settings_service'
import InvalidAssistantPresetException from '#exceptions/personalization/invalid_assistant_preset_exception'
import { serializeAvatarPreset } from '#theme/avatar_parts'
import CustomDescriptionNotAllowedException from '#exceptions/personalization/custom_description_not_allowed_exception'
import CustomDescriptionTooLongException from '#exceptions/personalization/custom_description_too_long_exception'

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Persona User',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    ...overrides,
  })
}

test.group('Personalization service (K024)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('ACC-27: registration provisions the starter defaults without mandatory setup', async ({
    assert,
  }) => {
    const accounts = await app.container.make(AccountService)
    const registered = await accounts.register({
      fullName: 'New Person',
      email: 'new-person@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')

    // The code-constant fallback ids must resolve to seeded starter presets
    // on a fresh-migrated DB.
    const personality = await AssistantPreset.findOrFail(STARTER_PERSONALITY_PRESET_ID)
    assert.equal(personality.kind, 'personality')
    const style = await AssistantPreset.findOrFail(STARTER_STYLE_PRESET_ID)
    assert.equal(style.kind, 'style')

    const profile = await AssistantProfile.findBy('userId', registered.user.id)
    assert.exists(profile)
    assert.equal(profile!.assistantName, 'Assistant')
    assert.equal(profile!.personalityPresetId, STARTER_PERSONALITY_PRESET_ID)
    assert.equal(profile!.stylePresetId, STARTER_STYLE_PRESET_ID)
    assert.equal(profile!.customDescription, '')
    assert.equal(profile!.avatarPreset, '')
    assert.isNull(profile!.avatarFileId)
  })

  test('ACC-27: provisioning for a later user copies the saved admin defaults', async ({
    assert,
  }) => {
    const admin = await createUser('defaults-admin@test.local', { role: 'instance_admin' })
    const service = await app.container.make(PersonalizationService)

    const friendly = await AssistantPreset.query()
      .where('kind', 'personality')
      .whereRaw("label->>'en' = ?", ['Friendly'])
      .firstOrFail()
    const detailed = await AssistantPreset.query()
      .where('kind', 'style')
      .whereRaw("label->>'en' = ?", ['Detailed'])
      .firstOrFail()

    await service.updateDefaults(
      { userId: admin.id, via: 'admin' },
      {
        defaultName: 'Nova',
        defaultPersonalityPresetId: friendly.id,
        defaultStylePresetId: detailed.id,
        defaultAvatarPreset: serializeAvatarPreset({
          shape: 'round',
          eyes: 'happy',
          mouth: 'grin',
          accessory: 'bow',
          color: 'sky',
        }),
        allowCustomDescription: true,
        maxCustomDescriptionLength: 500,
      }
    )

    const user = await createUser('later-user@test.local')
    const profile = await service.getOrProvisionProfile(user.id)

    assert.equal(profile.assistantName, 'Nova')
    assert.equal(profile.personalityPresetId, friendly.id)
    assert.equal(profile.stylePresetId, detailed.id)
    assert.equal(
      profile.avatarPreset,
      serializeAvatarPreset({
        shape: 'round',
        eyes: 'happy',
        mouth: 'grin',
        accessory: 'bow',
        color: 'sky',
      })
    )
  })

  test('ACC-27: a pre-existing user gets a profile lazily, exactly once', async ({ assert }) => {
    const service = await app.container.make(PersonalizationService)
    const user = await createUser('legacy-user@test.local')

    const first = await service.getOrProvisionProfile(user.id)
    const second = await service.getOrProvisionProfile(user.id)

    assert.equal(first.userId, second.userId)
    assert.equal(first.assistantName, 'Assistant')
    assert.lengthOf(await AssistantProfile.query().where('user_id', user.id), 1)
  })

  test('ACC-20..23: updateProfile persists name, presets and description and logs with via', async ({
    assert,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const user = await createUser('updater@test.local')
    const playful = await AssistantPreset.query()
      .where('kind', 'personality')
      .whereRaw("label->>'en' = ?", ['Playful'])
      .firstOrFail()
    const casual = await AssistantPreset.query()
      .where('kind', 'style')
      .whereRaw("label->>'en' = ?", ['Casual'])
      .firstOrFail()

    const saved = await service.updateProfile(
      { userId: user.id, via: 'dashboard' },
      {
        assistantName: 'Buddy',
        personalityPresetId: playful.id,
        stylePresetId: casual.id,
        customDescription: 'Sound like a pirate sometimes.',
      }
    )

    assert.equal(saved.assistantName, 'Buddy')
    assert.equal(saved.personalityPresetId, playful.id)
    assert.equal(saved.stylePresetId, casual.id)
    assert.equal(saved.customDescription, 'Sound like a pirate sometimes.')

    await saved.refresh()
    assert.equal(saved.assistantName, 'Buddy')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'assistant.profile_updated')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'user')
    assert.equal(logs[0].result, 'success')
    assert.deepEqual(logs[0].params, { assistantName: 'Buddy', via: 'dashboard' })
  })

  test('ACC-21/22: kind mismatch and disabled presets are rejected', async ({ assert }) => {
    const service = await app.container.make(PersonalizationService)
    const user = await createUser('mismatch@test.local')
    const actor = { userId: user.id, via: 'dashboard' as const }

    const style = await AssistantPreset.query().where('kind', 'style').firstOrFail()
    await assert.rejects(
      () => service.updateProfile(actor, { personalityPresetId: style.id }),
      InvalidAssistantPresetException
    )

    const disabled = await service.createPreset(
      { userId: user.id, via: 'admin' },
      {
        kind: 'personality',
        label: { ar: 'معطّل', en: 'Disabled One' },
        instructions: 'Never selectable.',
        enabled: false,
      }
    )
    await assert.rejects(
      () => service.updateProfile(actor, { personalityPresetId: disabled.id }),
      InvalidAssistantPresetException
    )

    const profile = await service.getOrProvisionProfile(user.id)
    assert.notEqual(profile.personalityPresetId, style.id)
    assert.notEqual(profile.personalityPresetId, disabled.id)
  })

  test('ACC-24: bounds reject new descriptions but stored text survives disabling', async ({
    assert,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('bounds-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('bounded@test.local')
    const adminActor = { userId: admin.id, via: 'admin' as const }
    const actor = { userId: user.id, via: 'dashboard' as const }

    await service.updateProfile(actor, { customDescription: 'short and sweet' })

    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: null,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: false,
      maxCustomDescriptionLength: 500,
    })

    await assert.rejects(
      () => service.updateProfile(actor, { customDescription: 'a replacement text' }),
      CustomDescriptionNotAllowedException
    )

    const kept = await service.getOrProvisionProfile(user.id)
    assert.equal(kept.customDescription, 'short and sweet')

    // Resubmitting the unchanged text alongside a name change still works.
    const renamed = await service.updateProfile(actor, {
      assistantName: 'Renamed',
      customDescription: 'short and sweet',
    })
    assert.equal(renamed.assistantName, 'Renamed')
    assert.equal(renamed.customDescription, 'short and sweet')

    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: null,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: true,
      maxCustomDescriptionLength: 5,
    })
    await assert.rejects(
      () => service.updateProfile(actor, { customDescription: '123456' }),
      CustomDescriptionTooLongException
    )
  })

  test('ACC-23: admin preset CRUD logs, and deletion nulls profiles and the defaults reference', async ({
    assert,
  }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('crud-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('crud-user@test.local')
    const adminActor = { userId: admin.id, via: 'admin' as const }

    const preset = await service.createPreset(adminActor, {
      kind: 'personality',
      label: { ar: 'هادئ', en: 'Calm' },
      instructions: 'Stay calm and measured.',
      enabled: true,
      sortOrder: 5,
    })
    const renamed = await service.updatePreset(adminActor, preset.id, {
      label: { ar: 'هادئ جدًا', en: 'Very Calm' },
    })
    assert.equal(renamed.label.en, 'Very Calm')

    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: preset.id,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: true,
      maxCustomDescriptionLength: 500,
    })
    await service.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { personalityPresetId: preset.id }
    )

    await service.deletePreset(adminActor, preset.id)

    const profile = await service.getOrProvisionProfile(user.id)
    assert.isNull(profile.personalityPresetId)
    const defaults = await service.getDefaults()
    assert.isNull(defaults.defaultPersonalityPresetId)

    // K024-R3: the stored `assistant_defaults` row itself must be cleared,
    // not just masked by the resolver in getDefaults().
    const settings = await app.container.make(InstanceSettingRepository)
    const row = await settings.findByKey('assistant_defaults')
    assert.exists(row)
    assert.propertyVal(row!.value, 'defaultPersonalityPresetId', null)
    assert.propertyVal(row!.value, 'defaultName', 'Assistant')
    assert.isNull(await AssistantPreset.findBy('id', preset.id))

    const savedLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.assistant_preset_saved')
    assert.isAtLeast(savedLogs.length, 2)
    const deletedLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.assistant_preset_deleted')
    assert.lengthOf(deletedLogs, 1)
    const defaultsLogs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.assistant_defaults_updated')
    assert.lengthOf(defaultsLogs, 1)
  })

  test('ACC-23: preset kind is immutable after creation (K024-R4)', async ({ assert }) => {
    const service = await app.container.make(PersonalizationService)
    const admin = await createUser('kind-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('kind-user@test.local')
    const adminActor = { userId: admin.id, via: 'admin' as const }

    const preset = await service.createPreset(adminActor, {
      kind: 'personality',
      label: { ar: 'ثابت', en: 'Fixed' },
      instructions: 'A personality preset.',
      enabled: true,
    })
    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: preset.id,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: true,
      maxCustomDescriptionLength: 500,
    })
    await service.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { personalityPresetId: preset.id }
    )

    await assert.rejects(
      () =>
        service.updatePreset(adminActor, preset.id, {
          kind: 'style',
          label: { ar: 'منقول', en: 'Moved' },
        }),
      InvalidAssistantPresetException
    )

    const stored = await AssistantPreset.findByOrFail('id', preset.id)
    assert.equal(stored.kind, 'personality')

    const profile = await service.getOrProvisionProfile(user.id)
    assert.equal(profile.personalityPresetId, preset.id)
    const defaults = await service.getDefaults()
    assert.equal(defaults.defaultPersonalityPresetId, preset.id)

    // Same-kind edits still work.
    const edited = await service.updatePreset(adminActor, preset.id, {
      kind: 'personality',
      instructions: 'Updated instructions.',
    })
    assert.equal(edited.kind, 'personality')
    assert.equal(edited.instructions, 'Updated instructions.')
  })
})
