import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import User from '#models/user'
import ActivityLog from '#models/activity_log'
import InstanceSetting from '#models/instance_setting'
import RegistrationGate, {
  type RegistrationGateDecision,
  type RegistrationGateInput,
} from '#contracts/extensions/registration_gate'
import AccountService from '#services/account/account_service'
import RegistrationSettingsService from '#services/settings/registration_settings_service'
import UserRepository from '#repositories/account/user_repository'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import RegistrationWaitlistedException from '#exceptions/account/registration_waitlisted_exception'
import AccountSuspendedException from '#exceptions/account/account_suspended_exception'
import AccountNotFoundException from '#exceptions/account/account_not_found_exception'
import UserTransformer from '#transformers/user_transformer'
import { signupValidator, updateProfileValidator } from '#validators/user'
import { DateTime } from 'luxon'

class FakeRegistrationGate extends RegistrationGate {
  calls = 0
  decision: RegistrationGateDecision = { status: 'admit' }

  async evaluate(_input: RegistrationGateInput): Promise<RegistrationGateDecision> {
    this.calls++
    return this.decision
  }
}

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

async function captureValidationMessages(
  fn: () => Promise<unknown>
): Promise<Array<{ field?: string; rule?: string; message?: string }>> {
  try {
    await fn()
  } catch (error: any) {
    return (error?.messages ?? []) as Array<{ field?: string; rule?: string; message?: string }>
  }
  throw new Error('Expected validation to reject, but it succeeded')
}

test.group('Account foundation (K014)', (group) => {
  group.tap((t) => t.timeout(15_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('AC1: users has citext email, account columns, defaults and CHECK constraints', async ({
    assert,
  }) => {
    const { rows: columns } = await db.rawQuery(
      `select column_name, data_type, udt_name, is_nullable, column_default
       from information_schema.columns
       where table_schema = 'public' and table_name = 'users'
       order by ordinal_position`
    )
    const byName = new Map<string, any>(columns.map((row: any) => [row.column_name, row]))

    assert.equal(byName.get('email').udt_name, 'citext')
    assert.equal(byName.get('email').is_nullable, 'NO')

    assert.equal(byName.get('role').data_type, 'text')
    assert.equal(byName.get('role').is_nullable, 'NO')
    assert.include(byName.get('role').column_default, `'user'::text`)

    assert.equal(byName.get('status').data_type, 'text')
    assert.equal(byName.get('status').is_nullable, 'NO')
    assert.include(byName.get('status').column_default, `'active'::text`)

    assert.equal(byName.get('locale').data_type, 'text')
    assert.equal(byName.get('locale').is_nullable, 'NO')
    assert.include(byName.get('locale').column_default, `'en'::text`)

    assert.equal(byName.get('timezone').data_type, 'text')
    assert.equal(byName.get('timezone').is_nullable, 'NO')
    assert.include(byName.get('timezone').column_default, `'UTC'::text`)

    for (const column of ['email_verified_at', 'paused_until', 'closed_at', 'purge_after']) {
      assert.equal(byName.get(column).data_type, 'timestamp with time zone', column)
      assert.equal(byName.get(column).is_nullable, 'YES', column)
      assert.isNull(byName.get(column).column_default, column)
    }

    const { rows: uniques } = await db.rawQuery(
      `select conname from pg_constraint
       where conrelid = 'public.users'::regclass and contype = 'u'`
    )
    assert.deepEqual(uniques, [{ conname: 'users_email_unique' }])

    const { rows: checks } = await db.rawQuery(
      `select conname, pg_get_constraintdef(oid) as definition
       from pg_constraint
       where conrelid = 'public.users'::regclass and contype = 'c'
       order by conname`
    )
    const checkNames = checks.map((row: any) => row.conname)
    assert.includeMembers(checkNames, [
      'users_locale_check',
      'users_role_check',
      'users_status_check',
    ])
    const definitionOf = (name: string) =>
      checks.find((row: any) => row.conname === name).definition as string
    assert.include(definitionOf('users_role_check'), `'user'`)
    assert.include(definitionOf('users_role_check'), `'instance_admin'`)
    for (const allowed of ['active', 'paused', 'closed', 'suspended']) {
      assert.include(definitionOf('users_status_check'), `'${allowed}'`)
    }
    assert.include(definitionOf('users_locale_check'), `'ar'`)
    assert.include(definitionOf('users_locale_check'), `'en'`)
  })

  test('AC1: citext email uniqueness is case-insensitive and CHECK constraints reject invalid values', async ({
    assert,
  }) => {
    const created = await User.create({
      fullName: 'Case User',
      email: 'Case@Test.local',
      password: 'secret-password',
    })
    // Database defaults are applied server-side, so reload before asserting.
    const first = await User.findOrFail(created.id)
    assert.equal(first.role, 'user')
    assert.equal(first.status, 'active')
    assert.equal(first.locale, 'en')
    assert.equal(first.timezone, 'UTC')
    assert.isNull(first.emailVerifiedAt)

    const duplicate = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into users (email, password, created_at, updated_at)
           values ('case@test.local', 'hashed', now(), now())`
        )
      })
    })
    assert.equal(duplicate.code, '23505')

    const repository = await app.container.make(UserRepository)
    const found = await repository.findByEmail('CASE@TEST.LOCAL')
    assert.equal(found?.id, first.id)

    const invalidRole = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into users (email, password, role, created_at, updated_at)
           values ('bad-role@test.local', 'hashed', 'superadmin', now(), now())`
        )
      })
    })
    assert.equal(invalidRole.code, '23514')

    const invalidStatus = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into users (email, password, status, created_at, updated_at)
           values ('bad-status@test.local', 'hashed', 'banned', now(), now())`
        )
      })
    })
    assert.equal(invalidStatus.code, '23514')

    const invalidLocale = await captureRejection(async () => {
      await db.transaction(async (trx) => {
        await trx.rawQuery(
          `insert into users (email, password, locale, created_at, updated_at)
           values ('bad-locale@test.local', 'hashed', 'fr', now(), now())`
        )
      })
    })
    assert.equal(invalidLocale.code, '23514')
  })

  test('AC2: the first user becomes instance_admin without consulting RegistrationGate', async ({
    assert,
    cleanup,
  }) => {
    const fakeGate = new FakeRegistrationGate()
    app.container.swap(RegistrationGate, () => fakeGate)
    cleanup(() => app.container.restore(RegistrationGate))

    const service = await app.container.make(AccountService)
    const registered = await service.register({
      fullName: 'First Admin',
      email: 'first-admin@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')
    const user = registered.user

    assert.equal(user.role, 'instance_admin')
    assert.equal(fakeGate.calls, 0)

    const logRows = await ActivityLog.query().where('user_id', user.id)
    assert.lengthOf(logRows, 1)
    assert.equal(logRows[0].action, 'account.registered')
    assert.deepEqual(logRows[0].params, { role: 'instance_admin' })
  })

  test('AC2: a wait decision from the gate rejects registration as waitlisted', async ({
    assert,
    cleanup,
  }) => {
    const admin = await User.create({
      fullName: 'Existing Admin',
      email: 'existing-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })

    const fakeGate = new FakeRegistrationGate()
    fakeGate.decision = { status: 'wait', reasonCode: 'auth.registration.waitlisted' }
    app.container.swap(RegistrationGate, () => fakeGate)
    cleanup(() => app.container.restore(RegistrationGate))

    const service = await app.container.make(AccountService)
    let caught: unknown
    try {
      await service.register({
        fullName: 'Second User',
        email: 'second-wait@test.local',
        password: 'secret-password',
        ageConfirmed: true,
      })
    } catch (error) {
      caught = error
    }

    assert.instanceOf(caught, RegistrationWaitlistedException)
    assert.equal(
      (caught as RegistrationWaitlistedException).reasonCode,
      'auth.registration.waitlisted'
    )
    assert.isNull(await User.query().where('email', 'second-wait@test.local').first())
    assert.isNotNull(admin.id)
  })

  test('AC3: the default gate rejects while registration is closed and admits while open', async ({
    assert,
  }) => {
    const admin = await User.create({
      fullName: 'Gate Admin',
      email: 'gate-admin@test.local',
      password: 'secret-password',
      role: 'instance_admin',
    })
    const gate = await app.container.make(RegistrationGate)
    const settings = await app.container.make(RegistrationSettingsService)

    assert.deepEqual(await gate.evaluate({ email: 'someone@test.local' }), {
      status: 'reject',
      reasonCode: 'auth.registration.closed',
    })

    await settings.setOpen({ userId: admin.id, via: 'admin' }, true)
    assert.deepEqual(await gate.evaluate({ email: 'someone@test.local' }), { status: 'admit' })

    const logRows = await ActivityLog.query().where('user_id', admin.id)
    assert.lengthOf(logRows, 1)
    assert.equal(logRows[0].action, 'settings.registration_updated')
    assert.deepEqual(logRows[0].params, { open: true })

    await settings.setOpen({ userId: admin.id, via: 'admin' }, false)
    assert.deepEqual(await gate.evaluate({ email: 'someone@test.local' }), {
      status: 'reject',
      reasonCode: 'auth.registration.closed',
    })
  })

  test('AC6: updateProfile updates the actor profile, logs it, and rejects unknown accounts', async ({
    assert,
  }) => {
    const service = await app.container.make(AccountService)
    const registered = await service.register({
      fullName: 'Profile User',
      email: 'profile@test.local',
      password: 'secret-password',
      locale: 'en',
      timezone: 'UTC',
      ageConfirmed: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')
    const user = registered.user

    const updated = await service.updateProfile(
      { userId: user.id, via: 'dashboard' },
      { fullName: 'Renamed User', locale: 'ar', timezone: 'Africa/Cairo' }
    )
    assert.equal(updated.fullName, 'Renamed User')
    assert.equal(updated.locale, 'ar')
    assert.equal(updated.timezone, 'Africa/Cairo')

    const logRows = await ActivityLog.query().where('user_id', user.id)
    assert.isTrue(logRows.some((row) => row.action === 'account.profile_updated'))

    let caught: unknown
    try {
      await service.updateProfile(
        { userId: '01900000-0000-7000-8000-000000000099', via: 'dashboard' },
        { fullName: 'Ghost' }
      )
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, AccountNotFoundException)
    assert.equal((caught as AccountNotFoundException).code, 'ACCOUNT_NOT_FOUND')
  })

  test('AC6: suspended users cannot authenticate', async ({ assert }) => {
    const service = await app.container.make(AccountService)
    const registered = await service.register({
      fullName: 'Soon Suspended',
      email: 'suspended@test.local',
      password: 'secret-password',
      ageConfirmed: true,
    })
    if (registered.status !== 'created') throw new Error('expected created registration')
    const user = registered.user

    const authenticated = await service.authenticate('suspended@test.local', 'secret-password')
    assert.equal(authenticated.id, user.id)

    user.merge({ status: 'suspended' })
    await user.save()

    let caught: unknown
    try {
      await service.authenticate('suspended@test.local', 'secret-password')
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, AccountSuspendedException)
    assert.equal((caught as AccountSuspendedException).code, 'ACCOUNT_SUSPENDED')
  })

  test('K014-R3: UserTransformer exposes profile fields, emailVerified boolean, and never password', async ({
    assert,
  }) => {
    const created = await User.create({
      fullName: 'Ada Lovelace',
      email: 'transformer@test.local',
      password: 'secret-password',
      role: 'instance_admin',
      locale: 'ar',
      timezone: 'Africa/Cairo',
    })
    // Reload so database-defaulted columns (e.g. `status`) are present.
    const user = await User.findOrFail(created.id)

    const unverified = await UserTransformer.transform(user).resolve(
      app.container.createResolver(),
      0,
      -1
    )
    assert.deepEqual(Object.keys(unverified).sort(), [
      'createdAt',
      'email',
      'emailVerified',
      'fullName',
      'id',
      'initials',
      'locale',
      'role',
      'status',
      'timezone',
      'updatedAt',
    ])
    assert.equal(unverified.id, user.id)
    assert.equal(unverified.fullName, 'Ada Lovelace')
    assert.equal(unverified.email, 'transformer@test.local')
    assert.equal(unverified.role, 'instance_admin')
    assert.equal(unverified.status, 'active')
    assert.equal(unverified.locale, 'ar')
    assert.equal(unverified.timezone, 'Africa/Cairo')
    assert.isFalse(unverified.emailVerified)
    assert.isBoolean(unverified.emailVerified)
    assert.isTrue(DateTime.isDateTime(unverified.createdAt))
    assert.equal(unverified.createdAt, user.createdAt)
    assert.equal(unverified.updatedAt, user.updatedAt)
    assert.equal(unverified.initials, 'AL')
    assert.isFalse('password' in unverified)
    assert.isFalse(JSON.stringify(unverified).includes(user.password))

    user.merge({ emailVerifiedAt: DateTime.now() })
    await user.save()

    const verified = await UserTransformer.transform(user).resolve(
      app.container.createResolver(),
      0,
      -1
    )
    assert.isTrue(verified.emailVerified)
  })

  test('K014-R3: signup and profile validators accept valid IANA timezones and reject invalid ones', async ({
    assert,
  }) => {
    const validSignup = await signupValidator.validate(
      {
        fullName: 'Timezone User',
        email: 'timezone-valid@test.local',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        locale: 'en',
        timezone: 'Africa/Cairo',
        ageConfirmed: true,
      },
      { meta: { requireTerms: false } }
    )
    assert.equal(validSignup.timezone, 'Africa/Cairo')
    assert.equal(validSignup.locale, 'en')

    const invalidSignupMessages = await captureValidationMessages(async () => {
      await signupValidator.validate(
        {
          fullName: 'Timezone User',
          email: 'timezone-invalid@test.local',
          password: 'secret-password',
          passwordConfirmation: 'secret-password',
          timezone: 'Not/A_Zone',
          ageConfirmed: true,
        },
        { meta: { requireTerms: false } }
      )
    })
    const signupTimezoneError = invalidSignupMessages.find(
      (entry) => entry.field === 'timezone' && entry.rule === 'timezone'
    )
    assert.isDefined(signupTimezoneError)
    assert.include(signupTimezoneError?.message ?? '', 'timezone')

    const validProfile = await updateProfileValidator.validate({
      fullName: 'Renamed User',
      locale: 'ar',
      timezone: 'Africa/Cairo',
    })
    assert.equal(validProfile.timezone, 'Africa/Cairo')
    assert.equal(validProfile.locale, 'ar')

    const invalidProfileMessages = await captureValidationMessages(async () => {
      await updateProfileValidator.validate({ timezone: 'Not/A_Zone' })
    })
    const profileTimezoneError = invalidProfileMessages.find(
      (entry) => entry.field === 'timezone' && entry.rule === 'timezone'
    )
    assert.isDefined(profileTimezoneError)
    assert.include(profileTimezoneError?.message ?? '', 'timezone')
  })
})

async function emptyDatabase(): Promise<void> {
  // `testUtils.db().truncate()` cannot empty `activity_logs` (TRUNCATE is
  // revoked on the append-only table), so delete committed rows instead;
  // deleting users cascades to their activity entries.
  await ActivityLog.query().delete()
  await User.query().delete()
  await InstanceSetting.query().delete()
  await db.from('outbox').delete()
}

test.group('Account foundation concurrency (K014)', (group) => {
  group.tap((t) => t.timeout(15_000))

  test('AC2: two concurrent first sign-ups produce exactly one instance_admin', async ({
    assert,
    cleanup,
  }) => {
    await emptyDatabase()
    cleanup(emptyDatabase)

    const service = await app.container.make(AccountService)
    const results = await Promise.allSettled([
      service.register({
        fullName: 'Racer A',
        email: 'racer-a@test.local',
        password: 'secret-password',
        ageConfirmed: true,
      }),
      service.register({
        fullName: 'Racer B',
        email: 'racer-b@test.local',
        password: 'secret-password',
        ageConfirmed: true,
      }),
    ])

    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')
    assert.lengthOf(fulfilled, 1)
    assert.lengthOf(rejected, 1)

    const reason = (rejected[0] as PromiseRejectedResult).reason
    assert.instanceOf(reason, RegistrationClosedException)

    const users = await User.query()
    assert.lengthOf(users, 1)
    assert.equal(users[0].role, 'instance_admin')
  })
})
