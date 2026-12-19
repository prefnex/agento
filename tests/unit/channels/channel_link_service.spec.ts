import { createHash } from 'node:crypto'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import User from '#models/user'
import ChannelIdentity from '#models/channel_identity'
import ChannelLinkCode from '#models/channel_link_code'
import ActivityLog from '#models/activity_log'
import OutboxEntry from '#models/outbox_entry'
import ChannelLinkService from '#services/channels/channel_link_service'

const PASSWORD = 'secret-password'

async function makeUser(email: string): Promise<User> {
  return User.create({
    fullName: 'Link User',
    email,
    password: PASSWORD,
    emailVerifiedAt: DateTime.now(),
  })
}

/**
 * Holds the after-commit enqueue so outbox rows stay pending and
 * assertable (same pattern as the K034 webhook spec): a throwing enqueue
 * is exactly the designed "row stays pending until the reconciler runs"
 * state (QL-21).
 */
async function holdOutboxRowsPending(): Promise<() => void> {
  const queue = await app.container.make('queue')
  const originalEnqueue = queue.enqueue.bind(queue)
  queue.enqueue = async () => {
    throw new Error('test hold: keep the outbox row pending')
  }
  return () => {
    queue.enqueue = originalEnqueue
  }
}

test.group('ChannelLinkService code semantics (K035)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.teardown(async () => {
    try {
      const queue = await app.container.make('queue')
      await queue.getQueue('outbound').obliterate({ force: true })
    } catch {
      // Redis unreachable: nothing was enqueued either.
    }
  })

  test('create stores only the SHA-256 hash with a 10-minute expiry', async ({ assert }) => {
    const service = await app.container.make(ChannelLinkService)
    const user = await makeUser('link-hash@test.local')

    const { code, expiresAt } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })

    assert.isString(code)
    assert.isTrue(code.length >= 16)
    assert.approximately(expiresAt.diffNow('minutes').as('minutes'), 10, 0.05)

    const rows = await ChannelLinkCode.query().where('user_id', user.id)
    assert.lengthOf(rows, 1)
    const storedHash = Buffer.from(rows[0].codeHash)
    assert.deepEqual(storedHash, createHash('sha256').update(code).digest())
    // The plaintext appears nowhere on the stored row.
    assert.notInclude(JSON.stringify(rows[0].toJSON()), code)
    assert.isNull(rows[0].usedAt)
  })

  test('a second code invalidates the first (single active code)', async ({ assert }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-single-active@test.local')
      const actor = { userId: user.id, via: 'dashboard' as const }

      const first = await service.createLinkCode(actor)
      const second = await service.createLinkCode(actor)

      const firstRow = await ChannelLinkCode.query()
        .where('code_hash', createHash('sha256').update(first.code).digest())
        .firstOrFail()
      assert.isNotNull(firstRow.usedAt)

      const stale = await service.redeemLinkCode(first.code, {
        channel: 'telegram',
        externalId: '600001',
        externalChatId: '600001',
        displayName: 'Omar',
      })
      assert.deepEqual(stale, { outcome: 'invalid' })
      assert.equal(await ChannelIdentity.query().where('external_id', '600001').first(), null)

      const fresh = await service.redeemLinkCode(second.code, {
        channel: 'telegram',
        externalId: '600001',
        externalChatId: '600001',
        displayName: 'Omar',
      })
      assert.equal(fresh.outcome, 'linked')
    } finally {
      releaseOutboxHold()
    }
  })

  test('an expired code is rejected and changes nothing', async ({ assert }) => {
    const service = await app.container.make(ChannelLinkService)
    const user = await makeUser('link-expired@test.local')

    const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
    await ChannelLinkCode.query()
      .where('user_id', user.id)
      .update({ expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() })

    const result = await service.redeemLinkCode(code, {
      channel: 'telegram',
      externalId: '600002',
      externalChatId: '600002',
      displayName: null,
    })

    assert.deepEqual(result, { outcome: 'invalid' })
    assert.lengthOf(await ChannelIdentity.query(), 0)
    assert.lengthOf(await ActivityLog.query().where('user_id', user.id), 0)
    assert.lengthOf(await OutboxEntry.query().where('user_id', user.id), 0)
  })

  test('a replayed code is rejected after the first redeem', async ({ assert }) => {
    const releaseOutboxHold = await holdOutboxRowsPending()
    try {
      const service = await app.container.make(ChannelLinkService)
      const user = await makeUser('link-replay@test.local')
      const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })

      const first = await service.redeemLinkCode(code, {
        channel: 'telegram',
        externalId: '600003',
        externalChatId: '600003',
        displayName: 'Omar',
      })
      assert.equal(first.outcome, 'linked')

      const replay = await service.redeemLinkCode(code, {
        channel: 'telegram',
        externalId: '600004',
        externalChatId: '600004',
        displayName: 'Mallory',
      })
      assert.deepEqual(replay, { outcome: 'invalid' })

      const identities = await ChannelIdentity.query()
      assert.lengthOf(identities, 1)
      assert.equal(identities[0].externalId, '600003')

      const codeRow = await ChannelLinkCode.query().where('user_id', user.id).firstOrFail()
      assert.isNotNull(codeRow.usedAt)
    } finally {
      releaseOutboxHold()
    }
  })

  test('a code cannot claim an identity already linked to another account', async ({ assert }) => {
    const service = await app.container.make(ChannelLinkService)
    const owner = await makeUser('link-owner@test.local')
    const claimant = await makeUser('link-claimant@test.local')
    await ChannelIdentity.create({
      userId: owner.id,
      channel: 'telegram',
      externalId: '600005',
      displayName: 'Owner',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })

    const { code } = await service.createLinkCode({ userId: claimant.id, via: 'dashboard' })
    const result = await service.redeemLinkCode(code, {
      channel: 'telegram',
      externalId: '600005',
      externalChatId: '600005',
      displayName: 'Owner',
    })

    assert.deepEqual(result, { outcome: 'identity_taken' })

    const identity = await ChannelIdentity.findByOrFail('externalId', '600005')
    assert.equal(identity.userId, owner.id)

    // The claimant's code is not consumed by the rejected attempt.
    const codeRow = await ChannelLinkCode.query().where('user_id', claimant.id).firstOrFail()
    assert.isNull(codeRow.usedAt)
    assert.lengthOf(await ActivityLog.query().where('user_id', claimant.id), 0)
  })

  test('redeeming a fresh code for an identity already linked to the same account reports already_linked', async ({
    assert,
  }) => {
    const service = await app.container.make(ChannelLinkService)
    const user = await makeUser('link-already-same@test.local')
    const identity = await ChannelIdentity.create({
      userId: user.id,
      channel: 'telegram',
      externalId: '600007',
      displayName: 'Omar',
      notificationsEnabled: true,
      approvalsEnabled: true,
      linkedAt: DateTime.now(),
    })

    const { code } = await service.createLinkCode({ userId: user.id, via: 'dashboard' })
    const result = await service.redeemLinkCode(code, {
      channel: 'telegram',
      externalId: '600007',
      externalChatId: '600007',
      displayName: 'Omar',
    })

    assert.deepEqual(result, {
      outcome: 'already_linked',
      userId: user.id,
      identityId: identity.id,
    })
    // No second identity, no log, and the code is not consumed here.
    assert.lengthOf(await ChannelIdentity.query(), 1)
    assert.lengthOf(await ActivityLog.query().where('user_id', user.id), 0)
    const codeRow = await ChannelLinkCode.query().where('user_id', user.id).firstOrFail()
    assert.isNull(codeRow.usedAt)
  })

  test('an unknown code is invalid and writes nothing', async ({ assert }) => {
    const service = await app.container.make(ChannelLinkService)
    const result = await service.redeemLinkCode('not-a-real-code', {
      channel: 'telegram',
      externalId: '600006',
      externalChatId: '600006',
      displayName: null,
    })

    assert.deepEqual(result, { outcome: 'invalid' })
    assert.lengthOf(await ChannelIdentity.query(), 0)
    assert.lengthOf(await ChannelLinkCode.query(), 0)
  })
})

/**
 * K035-R1: concurrent creates must still leave exactly one active code.
 * This group deliberately runs outside the global transaction so each
 * create opens its own real transaction and contends on the advisory
 * lock; the user row (and its codes, via cascade) is deleted afterwards.
 */
test.group('ChannelLinkService concurrent creates (K035-R1)', (group) => {
  group.tap((t) => t.timeout(30_000))

  test('two concurrent creates leave exactly one unused code', async ({ assert }) => {
    const service = await app.container.make(ChannelLinkService)
    const user = await makeUser('link-concurrent@test.local')
    try {
      const actor = { userId: user.id, via: 'dashboard' as const }
      await Promise.all([service.createLinkCode(actor), service.createLinkCode(actor)])

      const rows = await ChannelLinkCode.query().where('user_id', user.id)
      assert.lengthOf(rows, 2)
      const active = rows.filter((row) => row.usedAt === null)
      assert.lengthOf(active, 1)
    } finally {
      await User.query().where('id', user.id).delete()
    }
  })
})
