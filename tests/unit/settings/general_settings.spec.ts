import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import InstanceSetting from '#models/instance_setting'
import InstanceSettingRepository from '#repositories/settings/instance_setting_repository'
import GeneralSettingsService from '#services/settings/general_settings_service'

test.group('General settings service (K017)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  group.each.teardown(async () => {
    const service = await app.container.make(GeneralSettingsService)
    service.clearCache()
  })

  test('AC4: defaults to Agento and save writes the setting plus a settings.general_updated log', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'General Admin',
      email: 'general-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      status: 'active',
    })
    const service = await app.container.make(GeneralSettingsService)
    service.clearCache()

    assert.deepEqual(await service.getSettings(), { productName: 'Agento' })
    assert.equal(await service.getProductName(), 'Agento')

    const saved = await service.save({ userId: admin.id, via: 'admin' }, { productName: 'Acme HQ' })
    assert.deepEqual(saved, { productName: 'Acme HQ' })

    const row = await InstanceSetting.findOrFail('general')
    assert.deepEqual(row.value, { productName: 'Acme HQ' })

    const logs = await ActivityLog.query()
      .where('user_id', admin.id)
      .where('action', 'settings.general_updated')
    assert.lengthOf(logs, 1)
    assert.deepEqual(logs[0].params, { productName: 'Acme HQ' })
    assert.equal(logs[0].decisionSource, 'user')
    assert.equal(logs[0].result, 'success')
  })

  test('AC4: cached product name is served until clearCache or save refreshes it', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'Cache Admin',
      email: 'general-cache-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      status: 'active',
    })
    const service = await app.container.make(GeneralSettingsService)

    await service.save({ userId: admin.id, via: 'admin' }, { productName: 'Cached Name' })
    assert.equal(await service.getProductName(), 'Cached Name')

    const repository = await app.container.make(InstanceSettingRepository)
    await repository.upsert({
      key: 'general',
      value: { productName: 'Direct Db Name' },
      secretValueEncrypted: null,
    })

    // Still within the cache TTL: the stale value is served.
    assert.equal(await service.getProductName(), 'Cached Name')

    service.clearCache()
    assert.equal(await service.getProductName(), 'Direct Db Name')

    // Saving refreshes the cache immediately, without waiting for the TTL.
    await service.save({ userId: admin.id, via: 'admin' }, { productName: 'Saved Name' })
    assert.equal(await service.getProductName(), 'Saved Name')
  })
})
