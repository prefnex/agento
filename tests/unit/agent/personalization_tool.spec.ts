import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import AssistantPreset from '#models/assistant_preset'
import AssistantToolRegistry from '#agent/tools/registry'
import {
  UpdateAssistantProfileTool,
  UPDATE_ASSISTANT_PROFILE_TOOL_NAME,
  resolvePersonalizationToolDepsFromContainer,
} from '#agent/tools/personalization_tools'
import { TOOL_CATEGORIES_BY_ID } from '#contracts/assistant_tool'
import PersonalizationService from '#services/personalization/personalization_service'

async function createUser(email: string, overrides: Partial<User> = {}) {
  return User.create({
    fullName: 'Personalization Tool User',
    email,
    password: 'secret-password',
    role: 'user',
    status: 'active',
    ...overrides,
  })
}

function makeCtx(userId: string) {
  return {
    userId,
    conversationId: randomUUID(),
    taskId: randomUUID(),
    signal: new AbortController().signal,
    channel: 'telegram' as const,
  }
}

test.group('K087 update_assistant_profile tool contract & metadata', () => {
  test('is registered in the booted registry as non-sensitive inline under personalization category', async ({
    assert,
  }) => {
    assert.isTrue(TOOL_CATEGORIES_BY_ID.has('personalization'))

    const registry = await app.container.make(AssistantToolRegistry)
    const tool = registry.get(UPDATE_ASSISTANT_PROFILE_TOOL_NAME)
    assert.exists(tool)
    assert.equal(tool!.sensitive, false)
    assert.equal(tool!.execution, 'inline')
    assert.equal(tool!.category, 'personalization')
    assert.isTrue(typeof tool!.summary === 'string' && tool!.summary.trim().length > 0)
  })

  test('excludes avatarPreset from JSON schema, Vine validator, and execution patch', async ({
    assert,
  }) => {
    let called = false
    const tool = new UpdateAssistantProfileTool(async () => ({
      personalization: {
        async updateProfile() {
          called = true
          throw new Error('should not be called')
        },
      } as unknown as PersonalizationService,
    }))

    const properties = tool.parametersSchema.properties as Record<string, unknown>
    assert.notProperty(properties, 'avatarPreset')
    assert.equal(tool.parametersSchema.additionalProperties, false)

    const validated = (await tool.parametersValidator.validate({
      assistantName: 'Nova',
      avatarPreset: 'round:happy',
    })) as Record<string, unknown>
    assert.deepEqual(validated, { assistantName: 'Nova' })
    assert.notProperty(validated, 'avatarPreset')

    // Empty patch (or only disallowed avatarPreset) returns error outcome without calling service.
    const emptyResult = (await tool.execute(makeCtx(randomUUID()), {})) as Record<string, unknown>
    assert.equal(emptyResult.outcome, 'error')
    assert.isString(emptyResult.reason)
    assert.isFalse(called)

    const avatarOnlyResult = (await tool.execute(makeCtx(randomUUID()), {
      avatarPreset: 'round:happy',
    })) as Record<string, unknown>
    assert.equal(avatarOnlyResult.outcome, 'error')
    assert.isFalse(called)
  })

  test('describeFor lists enabled personality and style presets with id and label', ({
    assert,
  }) => {
    const tool = new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer)
    const registry = new AssistantToolRegistry()
    registry.register(tool)

    const defs = registry.definitions(
      {
        channel: 'telegram',
        availableAssistantPresets: [
          { id: 'p-1', kind: 'personality', label: 'Friendly' },
          { id: 'p-2', kind: 'personality', label: 'Playful' },
          { id: 's-1', kind: 'style', label: 'Concise' },
        ],
      },
      new Set(['personalization']),
      []
    )
    const def = defs.find((entry) => entry.name === UPDATE_ASSISTANT_PROFILE_TOOL_NAME)
    assert.exists(def)
    assert.include(def!.description, 'p-1 (Friendly)')
    assert.include(def!.description, 'p-2 (Playful)')
    assert.include(def!.description, 's-1 (Concise)')
  })
})

test.group('K087 update_assistant_profile tool execution', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('naming the assistant in chat saves profile, returns plain picked object, and writes via channel activity', async ({
    assert,
  }) => {
    const user = await createUser('k087-rename@test.local')
    const tool = new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer)
    const service = await app.container.make(PersonalizationService)

    const result = (await tool.execute(makeCtx(user.id), {
      assistantName: 'سلمى',
    })) as Record<string, unknown>

    assert.equal(result.outcome, 'updated')
    assert.equal(result.assistantName, 'سلمى')
    assert.deepEqual(Object.keys(result).sort(), [
      'assistantName',
      'customDescription',
      'outcome',
      'personalityPresetId',
      'stylePresetId',
    ])
    // Must be a plain object, not a Lucid model instance.
    assert.equal(Object.getPrototypeOf(result), Object.prototype)

    // Same profile row read by dashboard / PersonalizationService.
    const profile = await service.getOrProvisionProfile(user.id)
    assert.equal(profile.assistantName, 'سلمى')

    // Activity entry written with via 'channel'.
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'assistant.profile_updated')
    assert.lengthOf(logs, 1)
    assert.equal(logs[0].decisionSource, 'user')
    assert.equal(logs[0].result, 'success')
    assert.deepEqual(logs[0].params, { assistantName: 'سلمى', via: 'channel' })
  })

  test('switching style preset ("اتكلم أقصر" case) updates stylePresetId and null clears presets/description', async ({
    assert,
  }) => {
    const user = await createUser('k087-style@test.local')
    const tool = new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer)
    const service = await app.container.make(PersonalizationService)

    const concise = await AssistantPreset.query()
      .where('kind', 'style')
      .whereRaw("label->>'en' = ?", ['Concise'])
      .first()
    const targetStyle =
      concise ??
      (await AssistantPreset.query().where('kind', 'style').where('enabled', true).firstOrFail())

    const switched = (await tool.execute(makeCtx(user.id), {
      stylePresetId: targetStyle.id,
      customDescription: 'Keep answers brief and crisp.',
    })) as Record<string, unknown>

    assert.equal(switched.outcome, 'updated')
    assert.equal(switched.stylePresetId, targetStyle.id)
    assert.equal(switched.customDescription, 'Keep answers brief and crisp.')

    const saved = await service.getOrProvisionProfile(user.id)
    assert.equal(saved.stylePresetId, targetStyle.id)
    assert.equal(saved.customDescription, 'Keep answers brief and crisp.')

    // Passing null clears preset id and custom description.
    const cleared = (await tool.execute(makeCtx(user.id), {
      stylePresetId: null,
      customDescription: null,
    })) as Record<string, unknown>
    assert.equal(cleared.outcome, 'updated')
    assert.isNull(cleared.stylePresetId)
    assert.equal(cleared.customDescription, '')

    const afterClear = await service.getOrProvisionProfile(user.id)
    assert.isNull(afterClear.stylePresetId)
    assert.equal(afterClear.customDescription, '')
  })

  test('unknown, disabled, or wrong-kind preset id returns rejected outcome with reason and saves nothing', async ({
    assert,
  }) => {
    const admin = await createUser('k087-preset-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('k087-preset-user@test.local')
    const service = await app.container.make(PersonalizationService)
    const tool = new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer)

    const before = await service.getOrProvisionProfile(user.id)

    // 1. Unknown preset id.
    const unknownRes = (await tool.execute(makeCtx(user.id), {
      stylePresetId: randomUUID(),
    })) as Record<string, unknown>
    assert.equal(unknownRes.outcome, 'rejected')
    assert.isTrue(typeof unknownRes.reason === 'string' && unknownRes.reason.length > 0)

    // 2. Disabled preset id.
    const disabled = await service.createPreset(
      { userId: admin.id, via: 'admin' },
      {
        kind: 'style',
        label: { ar: 'معطّل', en: 'Disabled Style' },
        instructions: 'Disabled.',
        enabled: false,
      }
    )
    const disabledRes = (await tool.execute(makeCtx(user.id), {
      stylePresetId: disabled.id,
    })) as Record<string, unknown>
    assert.equal(disabledRes.outcome, 'rejected')
    assert.isTrue(typeof disabledRes.reason === 'string' && disabledRes.reason.length > 0)

    // 3. Kind mismatch (style preset passed as personalityPresetId).
    const enabledStyle = await AssistantPreset.query()
      .where('kind', 'style')
      .where('enabled', true)
      .firstOrFail()
    const mismatchRes = (await tool.execute(makeCtx(user.id), {
      personalityPresetId: enabledStyle.id,
    })) as Record<string, unknown>
    assert.equal(mismatchRes.outcome, 'rejected')
    assert.isTrue(typeof mismatchRes.reason === 'string' && mismatchRes.reason.length > 0)

    // Nothing was saved and no activity entry was written.
    const after = await service.getOrProvisionProfile(user.id)
    assert.equal(after.personalityPresetId, before.personalityPresetId)
    assert.equal(after.stylePresetId, before.stylePresetId)
    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'assistant.profile_updated')
    assert.lengthOf(logs, 0)
  })

  test('custom description rejected when admin disabled it or exceeds limit returns rejected outcome and saves nothing', async ({
    assert,
  }) => {
    const admin = await createUser('k087-desc-admin@test.local', { role: 'instance_admin' })
    const user = await createUser('k087-desc-user@test.local')
    const service = await app.container.make(PersonalizationService)
    const tool = new UpdateAssistantProfileTool(resolvePersonalizationToolDepsFromContainer)
    const adminActor = { userId: admin.id, via: 'admin' as const }

    // Admin disables custom descriptions.
    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: null,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: false,
      maxCustomDescriptionLength: 500,
    })

    const disabledRes = (await tool.execute(makeCtx(user.id), {
      customDescription: 'Talk like a coach.',
    })) as Record<string, unknown>
    assert.equal(disabledRes.outcome, 'rejected')
    assert.include(String(disabledRes.reason).toLowerCase(), 'disabled')

    const afterDisabled = await service.getOrProvisionProfile(user.id)
    assert.equal(afterDisabled.customDescription, '')

    // Admin enables custom descriptions with a 5-char cap.
    await service.updateDefaults(adminActor, {
      defaultName: 'Assistant',
      defaultPersonalityPresetId: null,
      defaultStylePresetId: null,
      defaultAvatarPreset: '',
      allowCustomDescription: true,
      maxCustomDescriptionLength: 5,
    })

    const tooLongRes = (await tool.execute(makeCtx(user.id), {
      customDescription: '123456',
    })) as Record<string, unknown>
    assert.equal(tooLongRes.outcome, 'rejected')
    assert.include(String(tooLongRes.reason), '5')

    const afterTooLong = await service.getOrProvisionProfile(user.id)
    assert.equal(afterTooLong.customDescription, '')

    const logs = await ActivityLog.query()
      .where('user_id', user.id)
      .where('action', 'assistant.profile_updated')
    assert.lengthOf(logs, 0)
  })
})
