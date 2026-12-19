import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import ActivityLogRepository from '#repositories/activity/activity_log_repository'
import ActivityService from '#services/activity/activity_service'

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function captureRejection(
  fn: () => Promise<unknown>
): Promise<{ code?: string; message?: string }> {
  try {
    await fn()
  } catch (error: any) {
    return { code: error?.code, message: error?.message }
  }
  throw new Error('Expected operation to reject, but it succeeded')
}

test.group('ActivityLog write side', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: activity_logs has expected columns, constraints, indexes, composite PK, and uuidv7() default', async ({
    assert,
  }) => {
    const { rows: columns } = await db.rawQuery(
      `select column_name, data_type, is_nullable, column_default
       from information_schema.columns
       where table_schema = 'public' and table_name = 'activity_logs'
       order by ordinal_position`
    )

    assert.deepEqual(columns, [
      {
        column_name: 'id',
        data_type: 'uuid',
        is_nullable: 'NO',
        column_default: 'uuidv7()',
      },
      {
        column_name: 'occurred_at',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'user_id',
        data_type: 'uuid',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'action',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'service',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'account_label',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'counterparty',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'decision_source',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'result',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'params',
        data_type: 'jsonb',
        is_nullable: 'NO',
        column_default: "'{}'::jsonb",
      },
      {
        column_name: 'approval_id',
        data_type: 'uuid',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        column_name: 'task_id',
        data_type: 'uuid',
        is_nullable: 'YES',
        column_default: null,
      },
    ])

    const { rows: primaryKey } = await db.rawQuery(
      `select a.attname
       from pg_index i
       cross join lateral unnest(i.indkey) with ordinality as k(attnum, ord)
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
       where i.indrelid = 'public.activity_logs'::regclass and i.indisprimary
       order by k.ord`
    )
    assert.deepEqual(primaryKey, [{ attname: 'id' }, { attname: 'occurred_at' }])

    const { rows: uniqueConstraints } = await db.rawQuery(
      `select conname from pg_constraint
       where conrelid = 'public.activity_logs'::regclass and contype = 'u'`
    )
    assert.deepEqual(uniqueConstraints, [])

    const { rows: foreignKeys } = await db.rawQuery(
      `select a.attname as column_name,
              c.confrelid::regclass::text as referenced_table,
              c.confdeltype as on_delete
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
       where c.conrelid = 'public.activity_logs'::regclass and c.contype = 'f'`
    )
    assert.deepEqual(foreignKeys, [
      { column_name: 'user_id', referenced_table: 'users', on_delete: 'c' },
    ])

    const { rows: checks } = await db.rawQuery(
      `select conname, pg_get_constraintdef(oid) as definition
       from pg_constraint
       where conrelid = 'public.activity_logs'::regclass and contype = 'c'
       order by conname`
    )
    assert.lengthOf(checks, 3)
    assert.equal(checks[0].conname, 'activity_logs_action_check')
    assert.include(checks[0].definition, '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$')
    assert.equal(checks[1].conname, 'activity_logs_decision_source_check')
    for (const allowed of ['direct', 'standing', 'automatic', 'user']) {
      assert.include(checks[1].definition, `'${allowed}'`)
    }
    assert.equal(checks[2].conname, 'activity_logs_result_check')
    for (const allowed of ['success', 'failed', 'rejected', 'expired']) {
      assert.include(checks[2].definition, `'${allowed}'`)
    }

    const { rows: indexes } = await db.rawQuery(
      `select indexname, indexdef
       from pg_indexes
       where schemaname = 'public' and tablename = 'activity_logs'
       order by indexname`
    )
    const indexByName = new Map(indexes.map((row: any) => [row.indexname, row.indexdef]))
    assert.include(
      indexByName.get('activity_logs_user_id_occurred_at_idx'),
      '(user_id, occurred_at DESC)'
    )
    assert.include(indexByName.get('activity_logs_user_id_service_idx'), '(user_id, service)')
  })

  test('AC2: ActivityService.append inside a transaction writes one row for the actor user with occurred_at set', async ({
    assert,
  }) => {
    const service = await app.container.make(ActivityService)
    const user = await User.create({
      fullName: 'Alice Example',
      email: 'ac2@example.com',
      password: 'secret-password',
    })

    const before = DateTime.now()
    const created = await db.transaction(async (trx) => {
      return service.append(
        { userId: user.id, via: 'dashboard' },
        {
          action: 'email.sent',
          decisionSource: 'direct',
          result: 'success',
          service: 'gmail',
          accountLabel: 'Work',
          counterparty: 'bob@example.com',
        },
        trx
      )
    })
    const after = DateTime.now()

    assert.instanceOf(created, ActivityLog)
    assert.match(created.id, UUID_V7)
    assert.equal(created.userId, user.id)
    assert.isTrue(DateTime.isDateTime(created.occurredAt))
    assert.isTrue(created.occurredAt.isValid)
    assert.isTrue(created.occurredAt.toMillis() >= before.toMillis() - 1000)
    assert.isTrue(created.occurredAt.toMillis() <= after.toMillis() + 1000)
    assert.deepEqual(created.params, {})

    const rows = await ActivityLog.query().withScopes((scopes) => scopes.forUser(user.id))
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].id, created.id)
    assert.equal(rows[0].userId, user.id)
    assert.equal(rows[0].action, 'email.sent')
    assert.equal(rows[0].service, 'gmail')
    assert.equal(rows[0].accountLabel, 'Work')
    assert.equal(rows[0].counterparty, 'bob@example.com')
    assert.equal(rows[0].decisionSource, 'direct')
    assert.equal(rows[0].result, 'success')
    assert.isNull(rows[0].approvalId)
    assert.isNull(rows[0].taskId)
  })

  test('AC3: when the caller transaction rolls back, the entry is not written', async ({
    assert,
  }) => {
    const service = await app.container.make(ActivityService)
    const user = await User.create({
      fullName: 'Bob Example',
      email: 'ac3@example.com',
      password: 'secret-password',
    })

    await assert.rejects(async () => {
      await db.transaction(async (trx) => {
        await service.append(
          { userId: user.id, via: 'job' },
          {
            action: 'task.executed',
            decisionSource: 'automatic',
            result: 'success',
          },
          trx
        )
        throw new Error('rollback caller transaction')
      })
    }, 'rollback caller transaction')

    const rows = await ActivityLog.query().withScopes((scopes) => scopes.forUser(user.id))
    assert.lengthOf(rows, 0)
  })

  test('AC4: the DB rejects invalid decision_source, invalid result, and null decision_source', async ({
    assert,
  }) => {
    const user = await User.create({
      fullName: 'Carol Example',
      email: 'ac4@example.com',
      password: 'secret-password',
    })

    const invalidSourceError = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into activity_logs (occurred_at, user_id, action, decision_source, result)
           values (now(), ?, 'email.sent', 'invalid_source', 'success')`,
          [user.id]
        )
      })
    })
    assert.equal(invalidSourceError.code, '23514')

    const invalidResultError = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into activity_logs (occurred_at, user_id, action, decision_source, result)
           values (now(), ?, 'email.sent', 'direct', 'invalid_result')`,
          [user.id]
        )
      })
    })
    assert.equal(invalidResultError.code, '23514')

    const nullSourceError = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into activity_logs (occurred_at, user_id, action, decision_source, result)
           values (now(), ?, 'email.sent', null, 'success')`,
          [user.id]
        )
      })
    })
    assert.equal(nullSourceError.code, '23502')
  })

  test('AC5: an entry stores action and params as given, and the table has no summary column', async ({
    assert,
  }) => {
    const service = await app.container.make(ActivityService)
    const user = await User.create({
      fullName: 'Dave Example',
      email: 'ac5@example.com',
      password: 'secret-password',
    })

    const params = {
      reason: 'policy_limit',
      amount: 42,
      notified: true,
    }

    await db.transaction(async (trx) => {
      await service.append(
        { userId: user.id, via: 'channel' },
        {
          action: 'approval.rejected',
          decisionSource: 'user',
          result: 'rejected',
          params,
        },
        trx
      )
    })

    const saved = await ActivityLog.query()
      .withScopes((scopes) => scopes.forUser(user.id))
      .firstOrFail()

    assert.equal(saved.action, 'approval.rejected')
    assert.deepEqual(saved.params, params)

    const { rows: summaryColumns } = await db.rawQuery(
      `select column_name
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'activity_logs'
         and column_name ilike '%summary%'`
    )
    assert.deepEqual(summaryColumns, [])
  })

  test('AC6: UPDATE and TRUNCATE on activity_logs fail, while INSERT and DELETE work', async ({
    assert,
  }) => {
    const service = await app.container.make(ActivityService)
    const user = await User.create({
      fullName: 'Eve Example',
      email: 'ac6@example.com',
      password: 'secret-password',
    })

    const entry = await db.transaction(async (trx) => {
      return service.append(
        { userId: user.id, via: 'admin' },
        {
          action: 'calendar.event_created',
          decisionSource: 'standing',
          result: 'success',
        },
        trx
      )
    })

    const assertAppendOnlyError = (error: { code?: string; message?: string }) => {
      const isPermissionDenied = error.code === '42501'
      const isTriggerRejection = error.message?.includes('append-only') ?? false
      assert.isTrue(
        isPermissionDenied || isTriggerRejection,
        `Expected Postgres error code 42501 or message containing "append-only", got code=${error.code} message=${error.message}`
      )
    }

    const updateError = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(`update activity_logs set action = 'tampered' where id = ?`, [entry.id])
      })
    })
    assertAppendOnlyError(updateError)

    const truncateError = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(`truncate table activity_logs`)
      })
    })
    assertAppendOnlyError(truncateError)

    const { rows: triggers } = await db.rawQuery(
      `select t.tgname, p.proname
       from pg_trigger t
       join pg_proc p on p.oid = t.tgfoid
       where t.tgrelid = 'public.activity_logs'::regclass and not t.tgisinternal
       order by t.tgname`
    )
    assert.deepEqual(triggers, [
      { tgname: 'activity_logs_reject_truncate', proname: 'activity_logs_reject_change' },
      { tgname: 'activity_logs_reject_update', proname: 'activity_logs_reject_change' },
    ])

    const stillPresent = await ActivityLog.query()
      .withScopes((scopes) => scopes.forUser(user.id))
      .firstOrFail()
    assert.equal(stillPresent.action, 'calendar.event_created')

    const deletedCount = await db.from('activity_logs').where('id', entry.id).delete()
    assert.equal(Number(deletedCount), 1)

    const afterDelete = await ActivityLog.query().withScopes((scopes) => scopes.forUser(user.id))
    assert.lengthOf(afterDelete, 0)
  })

  test('AC7: deleting a user deletes their activity_logs entries via cascade', async ({
    assert,
  }) => {
    const service = await app.container.make(ActivityService)
    const alice = await User.create({
      fullName: 'Alice Cascade',
      email: 'alice-ac7@example.com',
      password: 'secret-password',
    })
    const bob = await User.create({
      fullName: 'Bob Cascade',
      email: 'bob-ac7@example.com',
      password: 'secret-password',
    })

    await db.transaction(async (trx) => {
      await service.append(
        { userId: alice.id, via: 'dashboard' },
        { action: 'email.sent', decisionSource: 'direct', result: 'success' },
        trx
      )
      await service.append(
        { userId: bob.id, via: 'dashboard' },
        { action: 'email.sent', decisionSource: 'direct', result: 'success' },
        trx
      )
    })

    await alice.delete()

    const aliceEntries = await ActivityLog.query().withScopes((scopes) => scopes.forUser(alice.id))
    const bobEntries = await ActivityLog.query().withScopes((scopes) => scopes.forUser(bob.id))
    assert.lengthOf(aliceEntries, 0)
    assert.lengthOf(bobEntries, 1)
  })

  test('AC8: ActivityLogRepository and ActivityService expose no update or delete methods', async ({
    assert,
  }) => {
    const repoMethods = Object.getOwnPropertyNames(ActivityLogRepository.prototype).filter(
      (name) => name !== 'constructor'
    )
    const serviceMethods = Object.getOwnPropertyNames(ActivityService.prototype).filter(
      (name) => name !== 'constructor'
    )

    // K037 Q1 added read-only recency checks (hasRecentAction/hasRecentEntry)
    // for AI exhaustion mail suppression; K047 added read-only owner lists
    // (listForUser) for the data export; the append-only guarantee stands.
    assert.deepEqual(repoMethods, ['hasRecentAction', 'listForUser', 'appendForUser'])
    assert.deepEqual(serviceMethods, ['hasRecentEntry', 'listForUser', 'append'])

    const forbidden = /(update|delete|remove|destroy|truncate)/i
    for (const name of [...repoMethods, ...serviceMethods]) {
      assert.notMatch(name, forbidden)
    }

    assert.strictEqual(Object.getPrototypeOf(ActivityLogRepository.prototype), Object.prototype)
  })

  test('AC9: the DB rejects an action that is not a lowercase dotted key', async ({ assert }) => {
    const user = await User.create({
      fullName: 'Frank Example',
      email: 'ac9@example.com',
      password: 'secret-password',
    })

    for (const invalidAction of ['Sent an email', 'approval', 'Approval.Rejected', 'approval.']) {
      const error = await captureRejection(async () => {
        await db.transaction(async (trx) => {
          await trx.rawQuery(
            `insert into activity_logs (occurred_at, user_id, action, decision_source, result)
             values (now(), ?, ?, 'direct', 'success')`,
            [user.id, invalidAction]
          )
        })
      })
      assert.equal(error.code, '23514', `Expected 23514 for action "${invalidAction}"`)
    }

    for (const validAction of ['approval.rejected', 'calendar.event_created']) {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into activity_logs (occurred_at, user_id, action, decision_source, result)
           values (now(), ?, ?, 'direct', 'success')`,
          [user.id, validAction]
        )
      })
    }

    const rows = await ActivityLog.query()
      .withScopes((scopes) => scopes.forUser(user.id))
      .orderBy('action', 'asc')
    assert.deepEqual(
      rows.map((row) => row.action),
      ['approval.rejected', 'calendar.event_created']
    )
  })
})
