import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'
import testUtils from '@adonisjs/core/services/test_utils'
import { DevicePresenceStore } from '#contracts/device_presence_store'
import InMemoryDevicePresenceStore from '#integrations/queue/in_memory_device_presence_store'
import RedisDevicePresenceStore from '#integrations/queue/redis_device_presence_store'
import ActivityLog from '#models/activity_log'
import AiModel from '#models/ai_model'
import AiProvider from '#models/ai_provider'
import User from '#models/user'
import UserDevice from '#models/user_device'
import PromptAssembler from '#services/conversations/prompt_assembler'
import LiveSessionService from '#services/live/live_session_service'
import ScreenControlAvailabilityService from '#services/screen_control/screen_control_availability_service'
import { api, apiSignIn } from '#tests/helpers/api'
import { openLive } from '#tests/helpers/live'

const SECURITY = '/api/v1/settings/security'
const ROUTE = `${SECURITY}/screen-control`

async function createUser(email: string) {
  return User.create({
    fullName: 'Screen Control Tester',
    email,
    password: 'secret-password',
    emailVerifiedAt: DateTime.now(),
  })
}

async function createVisionModel() {
  const provider = await AiProvider.create({
    name: 'Screen Control Provider',
    sdkProvider: 'openai',
    apiKeyEncrypted: Buffer.from('stored-key'),
    enabled: true,
  })
  return AiModel.create({
    providerId: provider.id,
    modelKey: 'screen-control-vision',
    capabilities: ['chat', 'vision'],
    priceTier: '1',
    priority: 1,
    enabled: true,
  })
}

async function availability(userId: string) {
  const service = await app.container.make(ScreenControlAvailabilityService)
  return service.forUser(userId)
}

/** The availability changes after a stream opens or closes, not with it. */
async function waitForStatus(userId: string, status: string) {
  const deadline = Date.now() + 5000
  let state = await availability(userId)
  while (state.status !== status) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${status}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
    state = await availability(userId)
  }
}

test.group('Screen control availability (K113, P026)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(() => {
    const presence = new InMemoryDevicePresenceStore()
    app.container.swap(DevicePresenceStore, () => presence)
    return () => {
      app.container.restore(DevicePresenceStore)
      app.container.restore(LiveSessionService)
    }
  })

  test('AC1: the instructions state the right case in both languages (SCN-02)', async ({
    assert,
    client,
  }) => {
    const user = await createUser('screen-states@test.local')
    const { token, deviceId } = await apiSignIn(user)
    const save = (json: object) => api(client, 'put', ROUTE, { token, json })
    const expectState = async (status: string, device?: string) => {
      const state = await availability(user.id)
      assert.equal(state.status, status)
      for (const locale of ['en', 'ar']) {
        const prompt = new PromptAssembler().assemble({
          assistantName: 'Agento',
          locale,
          timezone: 'UTC',
          screenControl: state,
        })
        assert.include(
          prompt,
          i18nManager
            .locale(locale)
            .t(`common.assistant.system.screenControl.${status}`, { devices: device ?? '' })
        )
      }
    }

    await expectState('no_vision_model')
    await createVisionModel()
    await expectState('no_app')

    const refused = await save({ enabled: true, support: 'unsupported' })
    refused.assertStatus(422)
    assert.equal(refused.body().errors[0].code, 'SCREEN_CONTROL_UNSUPPORTED')
    await expectState('no_app')

    await save({ enabled: true, support: 'ready' })
    await expectState('offline', 'Agento App · Linux')

    const presence = await app.container.make(DevicePresenceStore)
    await presence.markOnline(deviceId, 'stream', 60_000)
    await expectState('ready', 'Agento App · Linux')

    await save({ support: 'permission_required' })
    await expectState('permission_required', 'Agento App · Linux')
    await save({ support: 'unsupported' })
    await expectState('unsupported', 'Agento App · Linux')

    await save({ enabled: false, support: 'ready' })
    await expectState('not_enabled')

    const logged = await ActivityLog.query().where('user_id', user.id).orderBy('id')
    assert.deepEqual(
      logged.map((entry) => entry.action),
      ['account.screen_control_enabled', 'account.screen_control_disabled']
    )
  })

  test('AC2: a device cannot enable another device', async ({ assert, client }) => {
    const user = await createUser('screen-own@test.local')
    const other = await createUser('screen-other@test.local')
    const mine = await apiSignIn(user)
    const second = await apiSignIn(user)
    const foreign = await apiSignIn(other)

    const response = await api(client, 'put', ROUTE, {
      token: mine.token,
      json: { enabled: true, support: 'ready', id: second.deviceId, deviceId: foreign.deviceId },
    })
    response.assertStatus(204)

    const enabled = await UserDevice.query().whereNotNull('screen_control_enabled_at')
    assert.deepEqual(
      enabled.map((device) => device.id),
      [mine.deviceId]
    )

    const seen = await api(client, 'get', SECURITY, { token: second.token })
    const listed = Object.fromEntries(
      seen.body().data.devices.map((device: any) => [device.id, device.screenControlEnabled])
    )
    assert.deepEqual(listed, { [mine.deviceId]: true, [second.deviceId]: false })
  })

  test('AC3: a disconnected or revoked device stops being available', async ({
    client,
    cleanup,
  }) => {
    const sessions = await app.container.make(LiveSessionService)
    sessions.setIntervalForTesting(20)
    app.container.swap(LiveSessionService, () => sessions)

    const user = await createUser('screen-live@test.local')
    await createVisionModel()
    const { token, deviceId } = await apiSignIn(user)
    await api(client, 'put', ROUTE, { token, json: { enabled: true, support: 'ready' } })

    const first = await openLive(token)
    cleanup(first.disconnect)
    await waitForStatus(user.id, 'ready')
    first.disconnect()
    await waitForStatus(user.id, 'offline')

    const again = await openLive(token)
    cleanup(again.disconnect)
    await waitForStatus(user.id, 'ready')
    await UserDevice.query().where('id', deviceId).update({ revokedAt: DateTime.now().toJSDate() })
    await waitForStatus(user.id, 'no_app')
  })

  test('AC3: presence in Redis ends by itself and per stream (DC-02)', async ({
    assert,
    cleanup,
  }) => {
    const presence = new RedisDevicePresenceStore()
    cleanup(() => presence.close())
    const deviceId = crypto.randomUUID()
    const online = async () => {
      const found = await presence.onlineAmong([deviceId])
      return found.has(deviceId)
    }

    assert.isFalse(await online())
    await presence.markOnline(deviceId, 'old', 5_000)
    await presence.markOnline(deviceId, 'new', 150)
    await presence.markOffline(deviceId, 'old')
    assert.isTrue(await online())
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.isFalse(await online())
  })
})
