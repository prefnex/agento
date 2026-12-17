import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test.group('users.id (K001)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('users.id is a uuid primary key with default uuidv7()', async ({ assert }) => {
    const { rows: columns } = await db.rawQuery(
      `select data_type, column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'users' and column_name = 'id'`
    )
    assert.deepEqual(columns, [{ data_type: 'uuid', column_default: 'uuidv7()' }])

    const { rows: primaryKey } = await db.rawQuery(
      `select a.attname from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = 'public.users'::regclass and i.indisprimary`
    )
    assert.deepEqual(primaryKey, [{ attname: 'id' }])
  })

  test('User.create gets a version 7 UUID set by the database', async ({ assert }) => {
    const user = await User.create({
      fullName: 'Test User',
      email: 'uuid@example.com',
      password: 'secret-password',
    })

    assert.isString(user.id)
    assert.match(user.id, UUID_V7)

    const row = await db.from('users').where('email', 'uuid@example.com').firstOrFail()
    assert.equal(row.id, user.id)
  })

  test('two users created one after the other have ids in creation order', async ({ assert }) => {
    const first = await User.create({ email: 'first@example.com', password: 'secret-password' })
    const second = await User.create({ email: 'second@example.com', password: 'secret-password' })

    assert.isTrue(first.id < second.id)

    const ordered = await User.query().whereIn('id', [first.id, second.id]).orderBy('id', 'asc')
    assert.deepEqual(
      ordered.map((user) => user.email),
      ['first@example.com', 'second@example.com']
    )
  })
})
