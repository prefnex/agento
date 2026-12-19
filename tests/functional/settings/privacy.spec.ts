import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { TOTP } from 'otpauth'
import User from '#models/user'
import Message from '#models/message'
import DeletionRequest from '#models/deletion_request'
import UserKey from '#models/user_key'
import UserSecret from '#models/user_secret'
import StandingApproval from '#models/standing_approval'
import OutboxEntry from '#models/outbox_entry'
import { DateTime } from 'luxon'
import DeviceService from '#services/account/device_service'
import TwoFactorService from '#services/account/two_factor_service'
import ThemeService from '#services/appearance/theme_service'
import MemoryService from '#services/memory/memory_service'
import ConversationService from '#services/conversations/conversation_service'
import VaultService from '#services/vault/vault_service'
import DataExportService from '#services/privacy/data_export_service'
import { dataExportJob } from '#jobs/privacy/data_export_job'
import { retentionPurgeJob } from '#jobs/privacy/retention_purge_job'
import ErasureService from '#services/privacy/erasure_service'
import RetentionOptionsSettingsService from '#services/settings/retention_options_settings_service'
import AuthTokenService from '#services/account/auth_token_service'
import InstanceSetting from '#models/instance_setting'

async function authSessionFor(
  user: User,
  extra: Record<string, unknown> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createUser(email: string, locale = 'en'): Promise<User> {
  return User.create({ fullName: 'Privacy Tester', email, password: 'secret-password', locale })
}

async function createAdmin(email: string): Promise<User> {
  const admin = await User.create({
    fullName: 'Privacy Admin',
    email,
    password: 'secret-password',
    role: 'instance_admin',
  })
  const service = await app.container.make(TwoFactorService)
  const actor = { userId: admin.id, via: 'dashboard' as const }
  const setup = await service.beginSetup(actor, Date.now())
  await service.confirmSetup(
    actor,
    TOTP.generate({ secret: setup.manualSecret }),
    setup.encryptedPendingSecret,
    Date.now(),
    Date.now() + 15 * 60_000
  )
  return admin
}

function actorFor(user: User) {
  return { userId: user.id, via: 'dashboard' as const }
}

async function* chunksOf(data: Uint8Array) {
  yield data
}

test.group('Privacy & data settings (K047)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('privacy section props carry auto-memory, retention pick, options and idle export state', async ({
    assert,
    client,
  }) => {
    const user = await createUser('k047-props@test.local')
    const page = await client
      .get('/settings/privacy')
      .withSession(await authSessionFor(user))
      .withInertia()
    page.assertStatus(200)
    page.assertInertiaComponent('dashboard')
    assert.equal(page.inertiaProps.settingsSection, 'privacy')

    const privacy = page.inertiaProps.settingsData.privacy as {
      autoMemory: boolean
      retentionDays: number | null
      retentionOptions: Array<number | null>
      export: { state: string; requestedAt: string | null; available: boolean }
    }
    assert.isTrue(privacy.autoMemory)
    // K047-R3: unset accounts display the effective instance default.
    assert.equal(privacy.retentionDays, 365)
    assert.deepEqual(privacy.retentionOptions, [30, 90, 365, null])
    assert.isTrue(privacy.export.available)
    assert.equal(privacy.export.state, 'idle')
    assert.isNull(privacy.export.requestedAt)
  })

  test('auto-memory PATCH flips the shared preference', async ({ assert, client }) => {
    const user = await createUser('k047-automemory@test.local')
    const theme = await app.container.make(ThemeService)
    assert.isTrue(await theme.isAutoMemoryEnabled(user.id))

    const response = await client
      .patch('/settings/privacy/auto-memory')
      .withSession(await authSessionFor(user))
      .form({ autoMemory: false })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    assert.isFalse(await theme.isAutoMemoryEnabled(user.id))
  })

  test('retention PATCH persists a listed value and the K046 purge honors it', async ({
    assert,
    client,
  }) => {
    const user = await createUser('k047-retention@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const old = await conversations.appendMessage(actorFor(user), {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: 'old export-test message',
    })
    await db.rawQuery(`UPDATE messages SET created_at = now() - interval '40 days' WHERE id = ?`, [
      old.id,
    ])

    const retentionResponse = await client
      .patch('/settings/privacy/retention')
      .withSession(await authSessionFor(user))
      .form({ retentionDays: 30 })
      .withCsrfToken()
      .redirects(0)
    retentionResponse.assertStatus(302)
    const theme = await app.container.make(ThemeService)
    assert.equal(await theme.getRetentionDays(user.id), 30)

    await retentionPurgeJob.handle({}, { version: 1 })
    assert.isNull(await Message.find(old.id), 'message past the chosen retention is purged')
  })

  test('retention PATCH outside the configured options is rejected and nothing persists', async ({
    assert,
    client,
  }) => {
    const user = await createUser('k047-retention-bad@test.local')
    const response = await client
      .patch('/settings/privacy/retention')
      .withSession(await authSessionFor(user))
      .form({ retentionDays: 45 })
      .withCsrfToken()
      .redirects(0)
    response.assertStatus(302)
    assert.include(
      response.header('location') ?? '',
      '/',
      'validation failure redirects back without persisting'
    )

    const theme = await app.container.make(ThemeService)
    assert.isNull(await theme.getRetentionDays(user.id))
  })

  test('export end-to-end: archive has account data, no secret values/ciphertext, no password, vault metadata without bytes; single-use download', async ({
    assert,
    client,
  }) => {
    const vaultRoot = mkdtempSync(join(tmpdir(), 'vault-k047-export-'))
    process.env.VAULT_STORAGE_DIR = vaultRoot
    try {
      const user = await createUser('k047-export@test.local')
      const memories = await app.container.make(MemoryService)
      const conversations = await app.container.make(ConversationService)
      const vault = await app.container.make(VaultService)
      const exportsService = await app.container.make(DataExportService)

      await memories.create(actorFor(user), {
        type: 'fact',
        content: 'Exportable memory fact',
        source: 'chat',
      })
      const conversation = await conversations.getOrProvisionMain(user.id)
      await conversations.appendMessage(actorFor(user), {
        conversationId: conversation.id,
        role: 'user',
        inputType: 'text',
        content: 'Exportable message content',
      })
      await vault.upload(actorFor(user), {
        name: 'export-bytes.txt',
        mimeType: 'text/plain',
        declaredSizeBytes: 12,
        source: chunksOf(Buffer.from('VAULTBYTES!')),
      })
      const key = await UserKey.query()
        .where('userId', user.id)
        .where('status', 'active')
        .orderBy('version', 'desc')
        .first()
      assert.exists(key, 'vault upload provisioned the user key')
      await UserSecret.create({
        userId: user.id,
        userKeyId: key!.id,
        kind: 'api_key',
        label: 'export key',
        allowedHost: 'example.com',
        ciphertext: Buffer.from('ciphertext-bytes-xyz'),
        nonce: Buffer.alloc(24, 3),
        aiProviderId: null,
        connectionId: null,
        expiresAt: null,
        rotatedAt: null,
      })
      await StandingApproval.create({
        userId: user.id,
        actionType: 'web_fetch',
        counterparty: 'example.com',
        amountCapMinor: null,
        currency: null,
        constraints: null,
        expiresAt: DateTime.now().plus({ days: 7 }),
        revokedAt: null,
      })
      const requested = await exportsService.requestExport(actorFor(user))
      assert.equal(requested.state, 'pending')

      // One active export: a second request returns the same state
      // and issues no second token (the outbox row itself is
      // consumed by the after-commit enqueue, so the token row is
      // the durable dedupe evidence).
      const again = await exportsService.requestExport(actorFor(user))
      assert.equal(again.state, 'pending')
      assert.equal(again.requestedAt, requested.requestedAt)
      const tokens = await app.container.make(AuthTokenService)
      const activeTokens = await db
        .rawQuery(
          `SELECT id FROM auth_tokens WHERE user_id = ? AND purpose = 'data_export' AND used_at IS NULL AND expires_at > now()`,
          [user.id]
        )
        .then((result) => (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows))
      assert.lengthOf(activeTokens, 1)
      const active = await tokens.findActiveForUser(user.id, 'data_export')
      assert.exists(active)
      const payload = {
        userId: user.id,
        archiveKey: Buffer.from(active!.tokenHash).toString('hex'),
      }
      await dataExportJob.handle(payload, { version: 1 })
      const readyStatus = await exportsService.exportStatus(actorFor(user))
      assert.equal(readyStatus.state, 'ready')

      const archivePath = join(
        // .adonisjs appRoot mirrors the source tree in tests.
        process.cwd(),
        'storage',
        'exports',
        `${payload.archiveKey}.json`
      )
      const raw = readFileSync(archivePath, 'utf8')
      const archive = JSON.parse(raw) as Record<string, any>
      assert.include(raw, 'Exportable memory fact')
      assert.include(raw, 'Exportable message content')
      assert.include(raw, 'export key', 'secret metadata rows are present')
      assert.notInclude(raw, 'ciphertext-bytes-xyz', 'secret ciphertext never exported')
      assert.notInclude(raw, 'secret-password', 'password never exported')
      assert.notInclude(raw, 'VAULTBYTES!', 'vault bytes never exported')
      assert.include(raw, 'export-bytes.txt', 'vault metadata (name) present')
      assert.equal(archive.sections.vaultFiles[0].name, 'export-bytes.txt')
      assert.isAbove(archive.counts.messages, 0)
      assert.isAbove(archive.counts.memories, 0)
      assert.property(archive.counts, 'userSecretsMetadata')
      assert.equal(archive.counts.standingApprovals, 1)
      assert.equal(archive.sections.standingApprovals[0].counterparty, 'example.com')
      assert.include(archive.note, 'metadata only')

      // Single-use session download: first 200, second 404.
      const first = await client
        .get('/settings/privacy/export/download')
        .withSession(await authSessionFor(user))
      first.assertStatus(200)
      assert.include(first.text(), 'Exportable memory fact')

      const second = await client
        .get('/settings/privacy/export/download')
        .withSession(await authSessionFor(user))
      second.assertStatus(404)

      const idleStatus = await exportsService.exportStatus(actorFor(user))
      assert.equal(idleStatus.state, 'idle')
    } finally {
      rmSync(vaultRoot, { recursive: true, force: true })
      delete process.env.VAULT_STORAGE_DIR
    }
  })

  test('foreign export token reads expired and cannot be consumed', async ({ assert }) => {
    const owner = await createUser('k047-foreign-owner@test.local')
    const other = await createUser('k047-foreign-other@test.local')
    const exportsService = await app.container.make(DataExportService)
    const tokens = await app.container.make(AuthTokenService)
    const issued = await tokens.issue({
      userId: owner.id,
      purpose: 'data_export',
      ttlMinutes: 60,
    })
    const archiveKey = createHash('sha256').update(issued.rawToken).digest('hex')
    await exportsService.buildExport(owner.id, archiveKey)
    try {
      assert.equal(await exportsService.downloadStatus(actorFor(other), issued.rawToken), 'expired')
      await assert.rejects(async () => {
        await exportsService.consumeDownload(actorFor(other), issued.rawToken)
      })
      const consumed = await exportsService.consumeDownload(actorFor(owner), issued.rawToken)
      assert.isString(consumed.path)
      await exportsService.deleteArchiveFile(consumed.archiveKey)
      await assert.rejects(async () => {
        await exportsService.consumeDownload(actorFor(owner), issued.rawToken)
      }, 'That export is not available.')
    } finally {
      rmSync(join(process.cwd(), 'storage', 'exports', `${archiveKey}.json`), { force: true })
    }
  })

  test('erase-everything: wrong word refused, right word with stale reauth refused, fresh reauth delegates to K046 preview', async ({
    assert,
    client,
  }) => {
    const user = await createUser('k047-erase@test.local')

    const wrong = await client
      .post('/settings/privacy/erase-everything')
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .form({ confirmationWord: 'wrong' })
      .withCsrfToken()
      .redirects(0)
    wrong.assertStatus(302)
    assert.equal(await DeletionRequest.query().where('userId', user.id).first(), undefined)

    const stale = await client
      .post('/settings/privacy/erase-everything')
      .withSession(await authSessionFor(user))
      .form({ confirmationWord: 'erase' })
      .withCsrfToken()
      .redirects(0)
    stale.assertStatus(302)
    assert.equal(await DeletionRequest.query().where('userId', user.id).first(), undefined)

    const fresh = await client
      .post('/settings/privacy/erase-everything')
      .withSession(await authSessionFor(user, { reauthenticatedAt: Date.now() }))
      .form({ confirmationWord: 'erase' })
      .withCsrfToken()
      .redirects(0)
    fresh.assertStatus(302)
    const preview = await DeletionRequest.query()
      .where('userId', user.id)
      .where('scope', 'everything')
      .where('status', 'pending')
      .first()
    assert.exists(preview, 'K046 everything preview created')
    fresh.assertStatus(302)
    assert.include(fresh.header('location') ?? '', `/privacy/forget/${preview!.id}`)
  })

  test('retention-options editor: instance_admin only, invalid lists rejected, valid list persisted and read back', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('k047-retention-admin@test.local')
    const regular = await createUser('k047-retention-regular@test.local')
    const settings = await app.container.make(RetentionOptionsSettingsService)
    const erasures = await app.container.make(ErasureService)

    const forbidden = await client
      .patch('/admin/instance/retention-options')
      .withSession(await authSessionFor(regular))
      .form({ optionsText: '30, 90', defaultDays: 30 })
      .withCsrfToken()
      .redirects(0)
    forbidden.assertStatus(403)

    const dup = await client
      .patch('/admin/instance/retention-options')
      .withSession(await authSessionFor(admin))
      .form({ optionsText: '30, 30', defaultDays: 30 })
      .withCsrfToken()
      .redirects(0)
    dup.assertStatus(302)
    assert.isNull(await InstanceSetting.query().where('key', 'message_retention_options').first())

    const outOfRange = await client
      .patch('/admin/instance/retention-options')
      .withSession(await authSessionFor(admin))
      .form({ optionsText: '30, 9999', defaultDays: 30 })
      .withCsrfToken()
      .redirects(0)
    outOfRange.assertStatus(302)
    assert.isNull(await InstanceSetting.query().where('key', 'message_retention_options').first())

    const defaultMissing = await client
      .patch('/admin/instance/retention-options')
      .withSession(await authSessionFor(admin))
      .form({ optionsText: '30, 90', defaultDays: 365 })
      .withCsrfToken()
      .redirects(0)
    defaultMissing.assertStatus(302)
    assert.isNull(await InstanceSetting.query().where('key', 'message_retention_options').first())

    const ok = await client
      .patch('/admin/instance/retention-options')
      .withSession(await authSessionFor(admin))
      .form({ optionsText: '30, 90, forever', defaultDays: 90 })
      .withCsrfToken()
      .redirects(0)
    ok.assertStatus(302)

    const saved = await settings.getSettings()
    assert.deepEqual(saved.options, [30, 90, null])
    assert.equal(saved.defaultDays, 90)
    assert.deepEqual(await erasures.retentionOptions(), [30, 90, null])
    const row = await InstanceSetting.query().where('key', 'message_retention_options').first()
    assert.exists(row)
    assert.equal((row!.value as { defaultDays?: number }).defaultDays, 90)
  })

  test('R1: forever (null) retention rejected when options exclude null, accepted when included', async ({
    assert,
    client,
  }) => {
    const user = await createUser('k047-r1@test.local')
    const settings = await app.container.make(RetentionOptionsSettingsService)
    const theme = await app.container.make(ThemeService)
    await settings.save(actorFor(user), { options: [30, 90], defaultDays: 30 })

    await client
      .patch('/settings/privacy/retention')
      .withSession(await authSessionFor(user))
      .form({ retentionDays: 30 })
      .withCsrfToken()
      .redirects(0)
    assert.equal(await theme.getRetentionDays(user.id), 30)

    const rejected = await client
      .patch('/settings/privacy/retention')
      .withSession(await authSessionFor(user))
      .json({ retentionDays: null })
      .withCsrfToken()
      .redirects(0)
    rejected.assertStatus(302)
    assert.equal(await theme.getRetentionDays(user.id), 30, 'null rejected, pick unchanged')

    await settings.save(actorFor(user), { options: [30, null], defaultDays: 30 })
    await client
      .patch('/settings/privacy/retention')
      .withSession(await authSessionFor(user))
      .json({ retentionDays: null })
      .withCsrfToken()
      .redirects(0)
    assert.isNull(await theme.getRetentionDays(user.id), 'null accepted when listed')
  })

  test('R3: unset account purge uses the instance default (400-day purged, 300-day kept at 365)', async ({
    assert,
  }) => {
    const user = await createUser('k047-r3@test.local')
    const conversations = await app.container.make(ConversationService)
    const conversation = await conversations.getOrProvisionMain(user.id)
    const ancient = await conversations.appendMessage(actorFor(user), {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: '400 days old',
    })
    const recent300 = await conversations.appendMessage(actorFor(user), {
      conversationId: conversation.id,
      role: 'user',
      inputType: 'text',
      content: '300 days old',
    })
    await db.rawQuery(`UPDATE messages SET created_at = now() - interval '400 days' WHERE id = ?`, [
      ancient.id,
    ])
    await db.rawQuery(`UPDATE messages SET created_at = now() - interval '300 days' WHERE id = ?`, [
      recent300.id,
    ])

    await retentionPurgeJob.handle({}, { version: 1 })
    assert.isNull(await Message.find(ancient.id), 'past default 365 purged')
    assert.isNotNull(await Message.find(recent300.id), 'within default 365 kept')
  })

  test('R2: disabled export refuses new requests but issued tokens stay downloadable', async ({
    assert,
    client,
  }) => {
    const admin = await createAdmin('k047-r2@test.local')
    const user = await createUser('k047-r2-user@test.local')
    const exportsService = await app.container.make(DataExportService)
    const settings = await app.container.make(RetentionOptionsSettingsService)
    const tokens = await app.container.make(AuthTokenService)

    const requested = await exportsService.requestExport(actorFor(user))
    assert.equal(requested.state, 'pending')

    const off = await client
      .patch('/admin/instance/data-export')
      .withSession(await authSessionFor(admin))
      .form({ enabled: false })
      .withCsrfToken()
      .redirects(0)
    off.assertStatus(302)
    assert.isFalse(await settings.getDataExportEnabled())

    await assert.rejects(async () => {
      await exportsService.requestExport(actorFor(user))
    }, 'Data export is not available on this instance right now.')

    const page = await client
      .get('/settings/privacy')
      .withSession(await authSessionFor(user))
      .withInertia()
    assert.isFalse(page.inertiaProps.settingsData.privacy.export.available)

    // In-flight token still builds + downloads while disabled.
    const active = await tokens.findActiveForUser(user.id, 'data_export')
    assert.exists(active)
    const archiveKey = Buffer.from(active!.tokenHash).toString('hex')
    await dataExportJob.handle({ userId: user.id, archiveKey }, { version: 1 })
    const consumed = await exportsService.consumeActiveDownload(actorFor(user))
    assert.isString(consumed.path)
    await exportsService.deleteArchiveFile(consumed.archiveKey)
  })

  test('R8/R9: concurrent requests mint one token/one job; stale pending self-heals', async ({
    assert,
  }) => {
    const user = await createUser('k047-r8r9@test.local')
    const exportsService = await app.container.make(DataExportService)
    const queue = await app.container.make('queue')
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = async () => {
      throw new Error('test hold: keep the outbox row pending')
    }
    try {
      const results = await Promise.allSettled([
        exportsService.requestExport(actorFor(user)),
        exportsService.requestExport(actorFor(user)),
      ])
      assert.isTrue(
        results.some((r) => r.status === 'fulfilled'),
        'at least the winner fulfills'
      )
      const activeTokens = await db.rawQuery(
        `SELECT id FROM auth_tokens WHERE user_id = ? AND purpose = 'data_export' AND used_at IS NULL`,
        [user.id]
      )
      const tokenRows = Array.isArray(activeTokens)
        ? activeTokens
        : (activeTokens as { rows: unknown[] }).rows
      assert.lengthOf(tokenRows, 1, 'exactly one active token')
      const jobs = await OutboxEntry.query().where('jobName', 'privacy.dataExport')
      assert.lengthOf(jobs, 1, 'exactly one queued build job')

      // Simulate a failed build: backdate the token past the heal
      // grace (expires_at - 60m = request time => age 3 minutes).
      await db.rawQuery(
        `UPDATE auth_tokens SET expires_at = now() + interval '57 minutes' WHERE user_id = ? AND purpose = 'data_export'`,
        [user.id]
      )
      const healed = await exportsService.requestExport(actorFor(user))
      assert.equal(healed.state, 'pending')
      const healJobs = await OutboxEntry.query().where('jobName', 'privacy.dataExport')
      assert.lengthOf(healJobs, 2, 'heal re-enqueued the build')
    } finally {
      queue.enqueue = originalEnqueue
    }
  })

  test('R9: expired-unconsumed token is cleared on the next request', async ({ assert }) => {
    const user = await createUser('k047-r9-expired@test.local')
    const exportsService = await app.container.make(DataExportService)
    const tokens = await app.container.make(AuthTokenService)
    await exportsService.requestExport(actorFor(user))
    await db.rawQuery(
      `UPDATE auth_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = ? AND purpose = 'data_export'`,
      [user.id]
    )
    const again = await exportsService.requestExport(actorFor(user))
    assert.equal(again.state, 'pending')
    const active = await tokens.findActiveForUser(user.id, 'data_export')
    assert.exists(active)
    const stale = await db.rawQuery(
      `SELECT id FROM auth_tokens WHERE user_id = ? AND purpose = 'data_export' AND expires_at <= now()`,
      [user.id]
    )
    const staleRows = Array.isArray(stale) ? stale : (stale as { rows: unknown[] }).rows
    assert.lengthOf(staleRows, 0, 'expired-unconsumed row deleted by issue path')
  })
})
