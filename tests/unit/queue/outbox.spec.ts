import { createServer } from 'node:net'
import { test } from '@japa/runner'
import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import queueConfig, { parseWorkerQueues, QUEUE_NAMES } from '#config/queue'
import type { QueueName } from '#config/queue'
import { defineJob } from '#jobs/define_job'
import { reconcileOutboxJob } from '#jobs/queue/reconcile_outbox'
import BullmqQueue from '#integrations/queue/bullmq_queue'
import User from '#models/user'
import OutboxEntry from '#models/outbox_entry'
import OutboxService from '#services/queue/outbox_service'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs = 4000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await condition()) {
      return
    }
    await sleep(20)
  }
  throw new Error('Timed out waiting for condition')
}

interface ReceivedJob {
  name: string
  data: unknown
  version: number
}

let received: ReceivedJob[] = []
let createdUserIds: string[] = []

const echoJob = defineJob({
  name: 'test.echo',
  queue: 'background',
  version: 1,
  payload: vine.create({
    message: vine.string().trim(),
    count: vine.number(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.echo', data, version: context.version })
  },
})

const interactiveJob = defineJob({
  name: 'test.outboxInteractive',
  queue: 'interactive',
  version: 1,
  payload: vine.create({
    label: vine.string(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.outboxInteractive', data, version: context.version })
  },
})

const backgroundJob = defineJob({
  name: 'test.outboxBackground',
  queue: 'background',
  version: 1,
  payload: vine.create({
    label: vine.string(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.outboxBackground', data, version: context.version })
  },
})

const versionedJob = defineJob({
  name: 'test.outboxVersioned',
  queue: 'scheduled',
  version: 2,
  previousVersions: [1],
  payload: vine.create({
    note: vine.string(),
  }),
  async handle(data, context) {
    received.push({ name: 'test.outboxVersioned', data, version: context.version })
  },
})

async function getBullmqQueue() {
  return app.container.make('queue')
}

async function obliterateAllQueues() {
  const queue = await getBullmqQueue()
  await Promise.all(QUEUE_NAMES.map((name) => queue.getQueue(name).obliterate({ force: true })))
}

async function createUser(email: string) {
  const user = await User.create({
    fullName: 'Outbox Tester',
    email,
    password: 'secret-password',
  })
  createdUserIds.push(user.id)
  return user
}

async function insertPendingRow(options: {
  id?: string
  userId?: string | null
  jobName: string
  queue: QueueName
  payload: unknown
  payloadVersion: number
  ageMs?: number
}): Promise<string> {
  const ageMs = options.ageMs ?? 120_000
  if (options.id) {
    const { rows } = await db.rawQuery(
      'insert into outbox (id, job_name, queue, payload, payload_version, created_at, user_id) ' +
        "values (?, ?, ?, ?::jsonb, ?, now() - (? || ' milliseconds')::interval, ?) returning id",
      [
        options.id,
        options.jobName,
        options.queue,
        JSON.stringify(options.payload),
        options.payloadVersion,
        String(ageMs),
        options.userId ?? null,
      ]
    )
    return rows[0].id
  }

  const { rows } = await db.rawQuery(
    'insert into outbox (job_name, queue, payload, payload_version, created_at, user_id) ' +
      "values (?, ?, ?::jsonb, ?, now() - (? || ' milliseconds')::interval, ?) returning id",
    [
      options.jobName,
      options.queue,
      JSON.stringify(options.payload),
      options.payloadVersion,
      String(ageMs),
      options.userId ?? null,
    ]
  )
  return rows[0].id
}

async function getClosedPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

test.group('Transactional outbox', (group) => {
  group.each.setup(async () => {
    received = []
    createdUserIds = []
    const queue = await getBullmqQueue()
    queue.register(echoJob, interactiveJob, backgroundJob, versionedJob, reconcileOutboxJob)
    await obliterateAllQueues()
    await db.rawQuery('truncate table outbox')
  })

  group.each.teardown(async () => {
    const queue = await getBullmqQueue()
    await queue.stopWorkers()
    await obliterateAllQueues()
    await db.rawQuery('truncate table outbox')
    if (createdUserIds.length > 0) {
      await db.from('users').whereIn('id', createdUserIds).delete()
    }
  })

  test('the outbox table has the planned columns, constraint and indexes', async ({ assert }) => {
    const { rows: columns } = await db.rawQuery(
      `select column_name, data_type, is_nullable, column_default
       from information_schema.columns
       where table_schema = 'public' and table_name = 'outbox'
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
        column_name: 'job_name',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'queue',
        data_type: 'text',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'payload',
        data_type: 'jsonb',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'payload_version',
        data_type: 'integer',
        is_nullable: 'NO',
        column_default: null,
      },
      {
        column_name: 'created_at',
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
        column_default: 'now()',
      },
      {
        column_name: 'user_id',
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
       where i.indrelid = 'public.outbox'::regclass and i.indisprimary
       order by k.ord`
    )
    assert.deepEqual(primaryKey, [{ attname: 'id' }])

    const { rows: foreignKeys } = await db.rawQuery(
      `select a.attname as column_name,
              c.confrelid::regclass::text as referenced_table,
              c.confdeltype as on_delete
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
       where c.conrelid = 'public.outbox'::regclass and c.contype = 'f'`
    )
    assert.deepEqual(foreignKeys, [
      { column_name: 'user_id', referenced_table: 'users', on_delete: 'c' },
    ])

    const { rows: checks } = await db.rawQuery(
      `select conname, pg_get_constraintdef(oid) as definition
       from pg_constraint
       where conrelid = 'public.outbox'::regclass and contype = 'c'
       order by conname`
    )
    assert.lengthOf(checks, 1)
    assert.equal(checks[0].conname, 'outbox_queue_check')
    for (const allowed of QUEUE_NAMES) {
      assert.include(checks[0].definition, `'${allowed}'`)
    }

    const { rows: indexes } = await db.rawQuery(
      `select indexname, indexdef
       from pg_indexes
       where schemaname = 'public' and tablename = 'outbox'
       order by indexname`
    )
    const indexByName = new Map(indexes.map((row: any) => [row.indexname, row.indexdef]))
    assert.include(indexByName.get('outbox_user_id_idx'), '(user_id)')
    assert.include(indexByName.get('outbox_created_at_idx'), '(created_at)')
  })

  test('AC1: add in a committed transaction writes one row and the job runs on its queue', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac1@example.com')

    let rowId = ''
    await db.transaction(async (trx) => {
      rowId = await service.add(user.id, 'test.echo', { message: '  hello  ', count: 1 }, trx)
      const row = await OutboxEntry.query({ client: trx }).where('id', rowId).firstOrFail()
      assert.equal(row.userId, user.id)
      assert.equal(row.jobName, 'test.echo')
      assert.equal(row.queue, 'background')
    })

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.echo',
      data: { message: 'hello', count: 1 },
      version: 1,
    })

    const job = await queue.getQueue('background').getJob(rowId)
    assert.isDefined(job)
    assert.equal(job!.queueName, 'background')
    assert.equal(job!.id, rowId)
  }).timeout(20000)

  test("AC2: when the caller's transaction rolls back, no row is written and no job runs", async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac2@example.com')

    let rowId = ''
    await assert.rejects(async () => {
      await db.transaction(async (trx) => {
        rowId = await service.add(user.id, 'test.echo', { message: 'hello', count: 2 }, trx)
        throw new Error('rollback caller transaction')
      })
    }, 'rollback caller transaction')

    const rows = await OutboxEntry.query().where('id', rowId)
    assert.lengthOf(rows, 0)
    assert.isUndefined(await queue.getQueue('background').getJob(rowId))

    await sleep(300)
    assert.lengthOf(received, 0)
  }).timeout(20000)

  test('AC3: with Redis unreachable at commit the row stays pending, and the reconciler enqueues it once Redis is back and the job runs once', async ({
    assert,
  }) => {
    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac3@example.com')

    const closedPort = await getClosedPort()
    const fakeQueue = new BullmqQueue({
      ...queueConfig,
      connection: { ...queueConfig.connection, port: closedPort },
    })
    fakeQueue.register(echoJob, interactiveJob, backgroundJob, versionedJob)

    // `app.container.swap` only accepts class tokens in AdonisJS 7 (it
    // throws for the string 'queue' binding), so the fake is installed
    // with `bindValue` and the original singleton is rebound afterwards.
    const originalQueue = await getBullmqQueue()
    app.container.bindValue('queue', fakeQueue)

    let rowId = ''
    try {
      await db.transaction(async (trx) => {
        rowId = await service.add(user.id, 'test.echo', { message: 'later', count: 7 }, trx)
      })
      // The caller did not throw even though Redis was unreachable at commit.
      await sleep(500)

      const row = await OutboxEntry.query().where('id', rowId).first()
      assert.isNotNull(row)
      assert.equal(row!.jobName, 'test.echo')
    } finally {
      app.container.bindValue('queue', originalQueue)
      await fakeQueue.close()
    }

    // Simulate the passage of the reconciler grace period.
    await db.rawQuery("update outbox set created_at = now() - interval '2 minutes' where id = ?", [
      rowId,
    ])

    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const enqueued = await service.reconcile()
    assert.equal(enqueued, 1)

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.echo',
      data: { message: 'later', count: 7 },
      version: 1,
    })

    const rows = await OutboxEntry.query().where('id', rowId)
    assert.lengthOf(rows, 0)

    await sleep(300)
    assert.lengthOf(received, 1)
  }).timeout(20000)

  test('AC4: the after-commit enqueue and the reconciler enqueuing the same row produce one job', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac4@example.com')

    let rowId = ''
    await db.transaction(async (trx) => {
      rowId = await service.add(user.id, 'test.echo', { message: 'once', count: 1 }, trx)
    })

    // The after-commit hook enqueued the job (no worker is running yet, so
    // it waits) and deleted the row.
    await waitUntil(async () => {
      const job = await queue.getQueue('background').getJob(rowId)
      return job !== undefined
    })
    await waitUntil(async () => {
      const rows = await OutboxEntry.query().where('id', rowId)
      return rows.length === 0
    })

    // Simulate a reconciler that read the row before the after-commit hook
    // deleted it: the same row id reappears as pending.
    await insertPendingRow({
      id: rowId,
      userId: user.id,
      jobName: 'test.echo',
      queue: 'background',
      payload: { message: 'once', count: 1 },
      payloadVersion: 1,
    })

    const enqueued = await service.reconcile()
    assert.equal(enqueued, 1)

    const waitingJobs = await queue
      .getQueue('background')
      .getJobs(['waiting', 'delayed', 'prioritized'])
    assert.lengthOf(waitingJobs, 1)
    assert.equal(waitingJobs[0].id, rowId)

    queue.startWorkers(['background'])
    await waitUntil(() => received.length === 1)
    await sleep(300)
    assert.lengthOf(received, 1)
    assert.deepEqual(received[0].data, { message: 'once', count: 1 })
  }).timeout(20000)

  test('AC5: the reconciler enqueues at most its batch cap per run, interactive rows first', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    const service = await app.container.make(OutboxService)

    assert.equal(queueConfig.outbox.batchCap, 500)

    await db.rawQuery(
      'insert into outbox (job_name, queue, payload, payload_version, created_at, user_id) ' +
        "select 'test.outboxBackground', 'background', jsonb_build_object('label', 'bg-' || g), 1, " +
        "now() - interval '2 hours' + (g * interval '1 second'), null " +
        'from generate_series(1, 501) as g'
    )
    await insertPendingRow({
      jobName: 'test.outboxInteractive',
      queue: 'interactive',
      payload: { label: 'interactive-first' },
      payloadVersion: 1,
      ageMs: 60_000,
    })

    const enqueued = await service.reconcile()
    assert.equal(enqueued, queueConfig.outbox.batchCap)

    const remaining = await OutboxEntry.query().orderBy('createdAt', 'asc')
    assert.lengthOf(remaining, 2)
    assert.deepEqual(
      remaining.map((row) => (row.payload as any).label),
      ['bg-500', 'bg-501']
    )
    for (const row of remaining) {
      assert.equal(row.queue, 'background')
    }

    // No workers are running, so the enqueued jobs are waiting. The
    // interactive job was enqueued before every background job (the
    // remaining cap was filled with the oldest background rows).
    const interactiveJobs = await queue
      .getQueue('interactive')
      .getJobs(['waiting', 'delayed', 'prioritized'])
    const backgroundJobs = await queue
      .getQueue('background')
      .getJobs(['waiting', 'delayed', 'prioritized'])
    assert.lengthOf(interactiveJobs, 1)
    assert.deepEqual(interactiveJobs[0].data.data, { label: 'interactive-first' })
    assert.lengthOf(backgroundJobs, queueConfig.outbox.batchCap - 1)
    const firstBackgroundTimestamp = Math.min(...backgroundJobs.map((job) => job.timestamp))
    assert.isAtMost(interactiveJobs[0].timestamp, firstBackgroundTimestamp)
    const backgroundLabels = backgroundJobs
      .map((job) => (job.data.data as any).label as string)
      .sort()
    assert.isTrue(backgroundLabels.includes('bg-1'))
    assert.isFalse(backgroundLabels.includes('bg-500'))
    assert.isFalse(backgroundLabels.includes('bg-501'))
  }).timeout(30000)

  test('AC6: an unknown job name or an invalid payload is rejected before anything is written', async ({
    assert,
  }) => {
    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac6@example.com')

    await assert.rejects(async () => {
      await db.transaction(async (trx) => {
        await service.add(user.id, 'test.unknown', {}, trx)
      })
    })

    await assert.rejects(async () => {
      await db.transaction(async (trx) => {
        await service.add(user.id, 'test.echo', { message: 'hello', count: 'two' }, trx)
      })
    })

    const rows = await OutboxEntry.query()
    assert.lengthOf(rows, 0)
  })

  test("AC7: a row's payload version is the job's current version", async ({ assert }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['scheduled'])

    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac7@example.com')

    let rowId = ''
    await db.transaction(async (trx) => {
      rowId = await service.add(user.id, 'test.outboxVersioned', { note: 'current' }, trx)
      const row = await OutboxEntry.query({ client: trx }).where('id', rowId).firstOrFail()
      assert.equal(row.payloadVersion, 2)
      assert.equal(row.queue, 'scheduled')
    })

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.outboxVersioned',
      data: { note: 'current' },
      version: 2,
    })

    // The reconciler enqueues a row with its stored previous version,
    // which the worker accepts.
    received = []
    const previousRowId = await insertPendingRow({
      userId: user.id,
      jobName: 'test.outboxVersioned',
      queue: 'scheduled',
      payload: { note: 'old' },
      payloadVersion: 1,
    })

    const enqueued = await service.reconcile()
    assert.equal(enqueued, 1)

    await waitUntil(() => received.length === 1)
    assert.deepEqual(received[0], {
      name: 'test.outboxVersioned',
      data: { note: 'old' },
      version: 1,
    })

    const rows = await OutboxEntry.query().where('id', previousRowId)
    assert.lengthOf(rows, 0)
  }).timeout(20000)

  test('AC8: once a job is enqueued its row is gone', async ({ assert }) => {
    const queue = await getBullmqQueue()
    queue.startWorkers(['background'])

    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-ac8@example.com')

    let rowId = ''
    await db.transaction(async (trx) => {
      rowId = await service.add(user.id, 'test.echo', { message: 'gone', count: 3 }, trx)
    })

    await waitUntil(() => received.length === 1)
    await waitUntil(async () => {
      const rows = await OutboxEntry.query().where('id', rowId)
      return rows.length === 0
    })

    const rows = await OutboxEntry.query().where('id', rowId)
    assert.lengthOf(rows, 0)
    assert.isDefined(await queue.getQueue('background').getJob(rowId))
  }).timeout(20000)

  test('AC9: deleting a user deletes their pending rows; a row with no user is kept', async ({
    assert,
  }) => {
    const alice = await createUser('outbox-ac9-alice@example.com')
    const bob = await createUser('outbox-ac9-bob@example.com')

    await insertPendingRow({
      userId: alice.id,
      jobName: 'test.echo',
      queue: 'background',
      payload: { message: 'alice', count: 1 },
      payloadVersion: 1,
    })
    const bobRowId = await insertPendingRow({
      userId: bob.id,
      jobName: 'test.echo',
      queue: 'background',
      payload: { message: 'bob', count: 1 },
      payloadVersion: 1,
    })
    const instanceRowId = await insertPendingRow({
      userId: null,
      jobName: 'test.echo',
      queue: 'background',
      payload: { message: 'instance', count: 1 },
      payloadVersion: 1,
    })

    await alice.delete()

    const aliceRows = await OutboxEntry.query().where('userId', alice.id)
    assert.lengthOf(aliceRows, 0)

    const bobRows = await OutboxEntry.query().where('id', bobRowId)
    assert.lengthOf(bobRows, 1)

    const instanceRows = await OutboxEntry.query().where('id', instanceRowId)
    assert.lengthOf(instanceRows, 1)
    assert.isNull(instanceRows[0].userId)
  })

  test('the reconcile job is scheduled every minute when a maintenance worker starts', async ({
    assert,
  }) => {
    const queue = await getBullmqQueue()
    queue.register(reconcileOutboxJob)

    assert.isDefined(queue.getDefinition('queue.reconcile'))
    assert.equal(queueConfig.outbox.reconcileEveryMs, 60_000)

    // The same code path bin/worker.ts uses when the served queues include
    // maintenance.
    const queueNames = parseWorkerQueues('maintenance')
    queue.startWorkers(queueNames)
    if (queueNames.includes('maintenance')) {
      await queue.schedule('queue.reconcile', queueConfig.outbox.reconcileEveryMs)
    }

    const maintenanceQueue = queue.getQueue('maintenance')
    const scheduler = await maintenanceQueue.getJobScheduler('queue.reconcile')
    assert.isDefined(scheduler)
    assert.equal(scheduler!.key, 'queue.reconcile')
    assert.equal(scheduler!.name, 'queue.reconcile')
    assert.equal(scheduler!.every, 60_000)
    assert.deepEqual(scheduler!.template?.data, { v: 1, data: {} })

    // Scheduling again updates the same scheduler instead of duplicating it.
    await queue.schedule('queue.reconcile', queueConfig.outbox.reconcileEveryMs)
    const schedulers = await maintenanceQueue.getJobSchedulers()
    assert.lengthOf(
      schedulers.filter((entry) => entry.key === 'queue.reconcile'),
      1
    )
  }).timeout(20000)

  test('R5: enqueue options persist in the outbox payload and the reconciler replays them', async ({
    assert,
  }) => {
    const service = await app.container.make(OutboxService)
    const user = await createUser('outbox-r5@example.com')
    const queue = await getBullmqQueue()

    // Hold the after-commit enqueue by throwing: the row stays pending
    // with its payload-carried options intact.
    const originalEnqueue = queue.enqueue.bind(queue)
    queue.enqueue = (async () => {
      throw new Error('test hold: keep the outbox row pending')
    }) as typeof queue.enqueue

    let rowId = ''
    try {
      await db.transaction(async (trx) => {
        rowId = await service.add(user.id, 'test.echo', { message: 'later', count: 3 }, trx, {
          attempts: 5,
          delay: 1234,
        })
      })
    } finally {
      queue.enqueue = originalEnqueue
    }

    const held = await OutboxEntry.findByOrFail('id', rowId)
    assert.equal(held.payload.attempts, 5)
    assert.equal(held.payload.delayMs, 1234)

    // Simulate the reconciler grace period, then reconcile with a
    // recording enqueue: attempts/delay must come back from the payload.
    await db.rawQuery("update outbox set created_at = now() - interval '2 minutes' where id = ?", [
      rowId,
    ])
    const recorded: Array<{ options: Record<string, unknown> }> = []
    queue.enqueue = (async (
      _jobName: string,
      _payload: unknown,
      options?: Record<string, unknown>
    ) => {
      recorded.push({ options: options ?? {} })
      return { id: rowId } as never
    }) as typeof queue.enqueue
    try {
      const enqueued = await service.reconcile()
      assert.equal(enqueued, 1)
    } finally {
      queue.enqueue = originalEnqueue
    }

    assert.lengthOf(recorded, 1)
    assert.equal(recorded[0].options.attempts, 5)
    assert.equal(recorded[0].options.delay, 1234)
    assert.isNull(await OutboxEntry.findBy('id', rowId))
  })
})
