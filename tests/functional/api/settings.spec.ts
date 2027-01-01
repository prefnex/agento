import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { TOTP } from 'otpauth'
import app from '@adonisjs/core/services/app'
import limiter from '@adonisjs/limiter/services/main'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiResponse } from '@japa/api-client'
import { ApiStateStore } from '#contracts/api_state_store'
import AuthToken from '#models/auth_token'
import ChannelIdentity from '#models/channel_identity'
import ChannelLinkCode from '#models/channel_link_code'
import Passkey from '#models/passkey'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import PasskeyService from '#services/account/passkey_service'
import type { Actor } from '#services/actor'
import ApprovalService from '#services/approvals/approval_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import DataExportService from '#services/privacy/data_export_service'
import UserSecretService from '#services/secrets/user_secret_service'
import SecuritySettingsService from '#services/settings/security_settings_service'
import { api, apiSignIn, configureMail, type Method } from '#tests/helpers/api'
import { FakeAuthenticator, registerViaService } from '#tests/helpers/passkey'

const SETTINGS = '/api/v1/settings'
const PASSWORD = 'secret-password'
const STORED_VALUE = 'sk-stored-secret-value'

type Call = [method: 'get' | 'post' | 'patch' | 'delete', path: string, json?: object]

async function signedIn(email: string, role = 'user') {
  const user = await User.create({
    fullName: 'App User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
    locale: 'en',
    role,
  })
  const { token } = await apiSignIn(user)
  const actor: Actor = { userId: user.id, via: 'app' }
  return { user, token, actor }
}

async function siteSession(user: User) {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId }
}

async function dataOf(answer: Promise<ApiResponse>) {
  const response = await answer
  return response.body().data
}

test.group('API settings (K102)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(() => limiter.clear())

  test('every section reads and saves, and the change shows on the site', async ({
    assert,
    client,
  }) => {
    const { user, token } = await signedIn('api-settings@test.local')
    const call = (...[method, path, json]: Call) =>
      api(client, method, `${SETTINGS}/${path}`, { token, json })
    const { personalityPresets } = await dataOf(call('get', 'assistant'))
    const [{ id: personalityPresetId } = { id: null }] = personalityPresets

    const saves: [status: number, ...Call][] = [
      [204, 'patch', 'account', { fullName: 'New Name', locale: 'en', timezone: 'Africa/Cairo' }],
      [200, 'post', 'account/pause', { duration: '24h' }],
      [204, 'patch', 'assistant', { assistantName: 'Nour', personalityPresetId, voice: 'ash' }],
      [204, 'patch', 'appearance', { themeMode: 'dark', reduceMotion: true, quietStart: '22:00' }],
      [201, 'post', 'approvals', { actionType: 'send_email', counterparty: 'a@example.test' }],
      [
        201,
        'post',
        'secrets',
        { label: 'Weather', kind: 'api_key', allowedHost: 'api.example.com', value: STORED_VALUE },
      ],
      [204, 'patch', 'privacy/auto-memory', { autoMemory: false }],
      [204, 'patch', 'privacy/retention', { retentionDays: 30 }],
    ]
    for (const [status, method, path, json] of saves) {
      const response = await call(method, path, json)
      assert.equal(response.status(), status, `${path} ${response.text()}`)
    }

    const page = await client
      .get('/settings/account')
      .withSession(await siteSession(user))
      .withInertia()
    const site = page.inertiaProps.settingsData as Record<string, any>
    const mine: Record<string, any> = {}
    for (const section of [
      'account',
      'security',
      'assistant',
      'appearance',
      'approvals',
      'secrets',
      'privacy',
      'channels',
    ]) {
      mine[section] = await dataOf(call('get', section))
    }
    assert.include(mine.account.profile, { fullName: 'New Name', timezone: 'Africa/Cairo' })
    assert.equal(site.account.status, 'paused')
    assert.equal(mine.account.pausedUntil, site.account.pausedUntil)
    assert.equal(site.assistant.profile.assistantName, 'Nour')
    assert.equal(site.assistant.profile.voice, 'ash')
    assert.equal(site.appearance.appearance.mode, 'dark')
    const me = await dataOf(api(client, 'get', '/api/v1/me', { token }))
    assert.include(me.theme, { mode: 'dark', motion: 'reduced' })
    assert.equal(site.privacy.retentionDays, 30)
    assert.isFalse(site.privacy.autoMemory)
    for (const section of ['assistant', 'appearance', 'approvals', 'secrets', 'privacy']) {
      assert.deepEqual(mine[section], site[section], section)
    }

    assert.deepEqual(await dataOf(api(client, 'get', SETTINGS, { token })), mine)

    const [standing] = mine.approvals.standingApprovals
    const [secret] = mine.secrets.secrets
    const ends: Call[] = [
      ['post', 'account/resume'],
      ['delete', `approvals/${standing.id}`],
      ['patch', `secrets/${secret.id}`, { value: 'sk-another' }],
      ['delete', `secrets/${secret.id}`],
    ]
    for (const [method, path, json] of ends) {
      const response = await call(method, path, json)
      assert.equal(response.status(), 204, path)
    }
    const after = await dataOf(call('get', 'secrets'))
    assert.isEmpty(after.secrets)
  })

  test('2FA is set up in the app and lets a blocked account in; its codes appear once (ACC-08)', async ({
    assert,
    client,
  }) => {
    const { user, token, actor } = await signedIn('api-2fa@test.local')
    const security = await app.container.make(SecuritySettingsService)
    await security.save(actor, { requireTwoFactorForAll: true })
    const call = (...[method, path, json]: Call) =>
      api(client, method, `${SETTINGS}/security${path}`, { token, json })
    const blocked = await call('get', '')
    assert.equal(blocked.body().errors[0].code, 'TWO_FACTOR_MANDATORY')
    const reauth = await api(client, 'post', '/api/v1/auth/reauth', {
      token,
      json: { password: PASSWORD },
    })
    reauth.assertStatus(204)

    const early = await call('post', '/2fa/confirm', { code: '123456' })
    assert.equal(early.body().errors[0].code, 'INVALID_TWO_FACTOR_CODE')
    const { manualSecret, qrSvg } = await dataOf(call('post', '/2fa/setup'))
    assert.include(qrSvg, '<svg')
    const wrong = await call('post', '/2fa/confirm', { code: '000000' })
    assert.equal(wrong.body().errors[0].code, 'INVALID_TWO_FACTOR_CODE')
    const { recoveryCodes } = await dataOf(
      call('post', '/2fa/confirm', { code: TOTP.generate({ secret: manualSecret }) })
    )
    assert.isNotEmpty(recoveryCodes)

    const later = await call('get', '')
    later.assertStatus(200)
    assert.isTrue(later.body().data.twoFactorEnabled)
    for (const once of [manualSecret, ...recoveryCodes]) assert.notInclude(later.text(), once)
    const again = await call('post', '/2fa/confirm', {
      code: TOTP.generate({ secret: manualSecret }),
    })
    assert.equal(again.body().errors[0].code, 'INVALID_TWO_FACTOR_CODE')
    const replaced = await dataOf(call('post', '/2fa/recovery-codes'))
    assert.notDeepEqual(replaced.recoveryCodes, recoveryCodes)

    const signIn = await api(client, 'post', '/api/v1/auth/login', {
      json: { email: user.email, password: PASSWORD },
    })
    assert.equal(signIn.body().data.status, 'two_factor_required')
  })

  test('sensitive steps need a fresh identity, and work after confirming it (IAM-14)', async ({
    assert,
    client,
    cleanup,
  }) => {
    cleanup(await configureMail())
    const { user, token } = await signedIn('api-fresh@test.local')
    await registerViaService(
      await app.container.make(PasskeyService),
      user,
      new FakeAuthenticator()
    )
    const passkey = await Passkey.findByOrFail('userId', user.id)
    const other = await siteSession(user)
    const steps: [status: number, ...Call][] = [
      [200, 'post', 'security/2fa/setup'],
      [202, 'post', 'account/email', { newEmail: 'api-fresh-new@test.local' }],
      [204, 'delete', `security/passkeys/${passkey.id}`],
      [204, 'delete', `security/devices/${other.deviceId}`],
      [204, 'post', 'security/devices/revoke-others'],
      [200, 'get', 'security/vault-key/export'],
      [202, 'post', 'security/vault-key/rotate', {}],
      [204, 'post', 'account/close'],
    ]
    const run = (...[method, path, json]: Call) =>
      api(client, method, `${SETTINGS}/${path}`, { token, json })
    for (const [, ...step] of steps) {
      const response = await run(...step)
      assert.equal(response.status(), 423, step[1])
      assert.equal(response.body().errors[0].code, 'REAUTH_REQUIRED')
    }

    const reauth = await api(client, 'post', '/api/v1/auth/reauth', {
      token,
      json: { password: PASSWORD },
    })
    reauth.assertStatus(204)
    const security = await dataOf(run('get', 'security'))
    assert.isTrue(security.reauthFresh)
    for (const [status, ...step] of steps) {
      const response = await run(...step)
      assert.equal(response.status(), status, `${step[1]} ${response.text()}`)
    }

    const signedOut = await run('get', 'account')
    signedOut.assertStatus(401)

    // The confirmation counts for 15 minutes and not one more.
    const state = await app.container.make(ApiStateStore)
    const second = await signedIn('api-stale@test.local')
    const { devices } = await dataOf(
      api(client, 'get', `${SETTINGS}/security`, { token: second.token })
    )
    await state.put('reauthenticated_at', devices[0].id, Date.now() - 15 * 60_000 - 1000, 60)
    const stale = await api(client, 'post', `${SETTINGS}/account/close`, { token: second.token })
    stale.assertStatus(423)
  })

  test('changing the password keeps this app and signs the rest out (ACC-07)', async ({
    assert,
    client,
  }) => {
    const { user, token } = await signedIn('api-password@test.local')
    const { token: otherToken } = await apiSignIn(user)
    const session = await siteSession(user)
    const reauth = { token, json: { password: PASSWORD } }
    await api(client, 'post', '/api/v1/auth/reauth', reauth)
    const change = (currentPassword: string) =>
      api(client, 'post', `${SETTINGS}/security/password`, {
        token,
        json: { currentPassword, password: 'new-password', passwordConfirmation: 'new-password' },
      })
    const wrong = await change('not-the-password')
    assert.equal(wrong.body().errors[0].code, 'E_INVALID_CREDENTIALS')
    const changed = await change(PASSWORD)
    changed.assertStatus(204)

    const here = await api(client, 'get', `${SETTINGS}/account`, { token })
    here.assertStatus(200)
    const there = await api(client, 'get', `${SETTINGS}/account`, { token: otherToken })
    there.assertStatus(401)
    const site = await client.get('/settings/account').withSession(session).redirects(0)
    site.assertStatus(302)
    assert.match(site.header('location')!, /^\/login/)
  })

  test('a link code from the app links Telegram, and expires after 10 minutes (ACC-03)', async ({
    assert,
    client,
  }) => {
    const { user, token } = await signedIn('api-telegram@test.local')
    const links = await app.container.make(ChannelLinkService)
    const code = async () =>
      dataOf(api(client, 'post', `${SETTINGS}/channels/telegram/link-code`, { token }))
    const redeem = (value: string) =>
      links.redeemLinkCode(value, {
        channel: 'telegram',
        externalId: '4242',
        externalChatId: '4242',
        displayName: 'Mona',
      })

    const first = await code()
    assert.closeTo(DateTime.fromISO(first.expiresAt).diffNow('minutes').minutes, 10, 0.5)
    await ChannelLinkCode.query()
      .where('userId', user.id)
      .update({ expiresAt: DateTime.now().minus({ seconds: 1 }) })
    const expired = await redeem(first.code)
    assert.equal(expired.outcome, 'invalid')
    const second = await code()
    const linked = await redeem(second.code)
    assert.equal(linked.outcome, 'linked')

    const channels = await api(client, 'get', `${SETTINGS}/channels`, { token })
    const { telegramIdentity } = channels.body().data
    assert.equal(telegramIdentity.displayName, 'Mona')
    assert.notInclude(channels.text(), second.code)
    const unlinked = await api(
      client,
      'delete',
      `${SETTINGS}/channels/telegram/${telegramIdentity.id}`,
      { token }
    )
    unlinked.assertStatus(204)
    assert.isNull(await ChannelIdentity.findBy('userId', user.id))
  })

  test('the data file downloads once, and no answer carries a stored secret', async ({
    assert,
    client,
  }) => {
    const { user, token, actor } = await signedIn('api-export@test.local')
    const secrets = await app.container.make(UserSecretService)
    const { id: secretId } = await secrets.create(actor, {
      label: 'Weather',
      kind: 'api_key',
      allowedHost: 'api.example.com',
      value: STORED_VALUE,
    })
    const answers: string[] = []
    const call = async (...[method, path, json]: Call) => {
      const response = await api(client, method, `${SETTINGS}/${path}`, { token, json })
      answers.push(response.text(), JSON.stringify(response.headers()))
      return response
    }

    const early = await call('get', 'privacy/export/download')
    assert.equal(early.body().errors[0].code, 'DATA_EXPORT_NOT_FOUND')
    const asked = await call('post', 'privacy/export')
    asked.assertStatus(202)
    const { tokenHash } = await AuthToken.findByOrFail({ userId: user.id, purpose: 'data_export' })
    const exports = await app.container.make(DataExportService)
    await exports.buildExport(user.id, Buffer.from(tokenHash).toString('hex'))
    const privacy = await call('get', 'privacy')
    assert.equal(privacy.body().data.export.state, 'ready')
    const file = await call('get', 'privacy/export/download')
    file.assertStatus(200)
    assert.include(file.text(), user.email)
    const twice = await call('get', 'privacy/export/download')
    twice.assertStatus(404)

    await api(client, 'post', '/api/v1/auth/reauth', { token, json: { password: PASSWORD } })
    for (const step of [
      ['get', 'account'],
      ['get', 'security'],
      ['get', 'assistant'],
      ['get', 'appearance'],
      ['get', 'approvals'],
      ['get', 'secrets'],
      ['get', 'channels'],
      ['get', 'security/vault-key/export'],
      ['post', 'security/passkeys/browser-url'],
      ['patch', `secrets/${secretId}`, { value: `${STORED_VALUE}-2` }],
      ['get', 'secrets'],
      ['delete', `secrets/${secretId}`],
    ] as Call[]) {
      const response = await call(...step)
      assert.isBelow(response.status(), 300, step[1])
    }
    assert.notInclude(answers.join('\n'), STORED_VALUE)
  })

  test("another user's rows are not found, and bad input is named", async ({ assert, client }) => {
    const owner = await signedIn('api-set-owner@test.local')
    const stranger = await signedIn('api-set-stranger@test.local')
    const secrets = await app.container.make(UserSecretService)
    const approvals = await app.container.make(ApprovalService)
    const secret = await secrets.create(owner.actor, {
      label: 'Weather',
      kind: 'api_key',
      allowedHost: 'api.example.com',
      value: STORED_VALUE,
    })
    const standing = await approvals.createStandingApproval(owner.actor, {
      actionType: 'send_email',
      counterparty: 'a@example.test',
      amountCapMinor: null,
      currency: null,
      expiresInDays: null,
    })
    const identity = await ChannelIdentity.create({
      userId: owner.user.id,
      channel: 'telegram',
      externalId: '777',
      displayName: 'Owner',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })
    await registerViaService(
      await app.container.make(PasskeyService),
      owner.user,
      new FakeAuthenticator()
    )
    const passkey = await Passkey.findByOrFail('userId', owner.user.id)
    const { deviceId } = await siteSession(owner.user)
    for (const { token } of [owner, stranger]) {
      await api(client, 'post', '/api/v1/auth/reauth', { token, json: { password: PASSWORD } })
    }

    const foreign: Call[] = [
      ['delete', `approvals/${standing.id}`],
      ['patch', `secrets/${secret.id}`, { value: 'x' }],
      ['delete', `secrets/${secret.id}`],
      ['delete', `channels/telegram/${identity.id}`],
      ['delete', `security/passkeys/${passkey.id}`],
      ['delete', `security/devices/${deviceId}`],
    ]
    for (const [method, path, json] of foreign) {
      const response = await api(client, method, `${SETTINGS}/${path}`, {
        token: stranger.token,
        json,
      })
      assert.equal(response.status(), 404, `${method} ${path}`)
    }

    const invalid: Call[] = [
      ['patch', 'account', { locale: 'fr' }],
      ['post', 'account/pause', { duration: '2h' }],
      ['post', 'account/email', { newEmail: 'nope' }],
      ['post', 'security/password', { currentPassword: PASSWORD, password: 'short' }],
      ['post', 'security/2fa/confirm', { code: '1' }],
      ['post', 'security/vault-key/rotate', { reencryptFiles: 'maybe' }],
      ['patch', 'assistant', { assistantName: 'x'.repeat(65) }],
      ['patch', 'appearance', { quietStart: '25:00' }],
      ['post', 'approvals', { actionType: 'send_email' }],
      ['post', 'secrets', { label: 'x' }],
      ['patch', `secrets/${secret.id}`, {}],
      ['patch', 'privacy/auto-memory', {}],
      ['patch', 'privacy/retention', { retentionDays: 31 }],
    ]
    for (const [method, path, json] of invalid) {
      const response = await api(client, method, `${SETTINGS}/${path}`, {
        token: owner.token,
        json,
      })
      assert.equal(response.status(), 422, `${method} ${path} ${response.text()}`)
      assert.equal(response.body().errors[0].code, 'E_VALIDATION_ERROR', `${method} ${path}`)
    }
    const noCurrency = await api(client, 'post', `${SETTINGS}/approvals`, {
      token: owner.token,
      json: { actionType: 'send_email', counterparty: 'a', amountCapMinor: 5 },
    })
    const [error] = noCurrency.body().errors
    assert.include(error, { code: 'STANDING_APPROVAL_INVALID', reason: 'currency_required' })
  })

  test("the assistant's documents are read, saved and restored by their owner only (ACC-45, ACC-46)", async ({
    assert,
    client,
  }) => {
    const { token } = await signedIn('api-documents@test.local')
    const other = await signedIn('api-documents-other@test.local')
    const path = `${SETTINGS}/assistant/documents`
    const call = (method: Method, rest = '', json?: object, as = token) =>
      api(client, method, `${path}${rest}`, { token: as, json })

    const first = await dataOf(call('get'))
    assert.deepEqual(
      first.documents.map(({ kind, author }: Record<string, string>) => [kind, author]),
      [
        ['soul', 'default'],
        ['style', 'default'],
      ]
    )
    const answers = async (status: number, ...args: Parameters<typeof call>) => {
      const response = await call(...args)
      assert.equal(response.status(), status, args.slice(0, 2).join(' '))
    }
    await answers(204, 'put', '/soul', { content: 'I am calm.' })
    await answers(422, 'put', '/soul', { content: 'a'.repeat(first.maxLength + 1) })
    await answers(422, 'put', '/memory', { content: 'x' })
    const saved = await dataOf(call('get'))
    assert.include(saved.documents[0], { content: 'I am calm.', author: 'user' })

    const { versions } = await dataOf(call('get', '/soul/versions'))
    assert.lengthOf(versions, 1)
    const restore = `/soul/versions/${versions[0].id}/restore`
    await answers(404, 'post', restore, undefined, other.token)
    await answers(204, 'post', restore)
    const restored = await dataOf(call('get'))
    assert.equal(restored.documents[0].content, first.documents[0].content)
  })
})
