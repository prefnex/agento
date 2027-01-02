import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import User from '#models/user'
import RegistrationGate, {
  type RegistrationGateDecision,
  type RegistrationGateInput,
} from '#contracts/extensions/registration_gate'
import RegistrationLifecycle, {
  type RegistrationCompletionInput,
  type RegistrationFormAvailabilityInput,
} from '#contracts/extensions/registration_lifecycle'
import AccountService from '#services/account/account_service'
import RegistrationClosedException from '#exceptions/account/registration_closed_exception'
import EmailAlreadyRegisteredException from '#exceptions/account/email_already_registered_exception'
import { api } from '#tests/helpers/api'

const PASSWORD = 'secret-password'
const TOKEN = 'admission-token-fixture'

/** Neutral fixture: admits only the fixture token; records completions. */
class FixtureGate extends RegistrationGate {
  calls = 0
  async evaluate(input: RegistrationGateInput): Promise<RegistrationGateDecision> {
    this.calls++
    return input.token === TOKEN
      ? { status: 'admit' }
      : { status: 'reject', reasonCode: 'auth.registration.closed' }
  }
}

class FixtureLifecycle extends RegistrationLifecycle {
  completions: RegistrationCompletionInput[] = []
  fail = false
  async isFormAvailable(input: RegistrationFormAvailabilityInput): Promise<boolean> {
    return input.token === TOKEN
  }
  async complete(input: RegistrationCompletionInput): Promise<void> {
    if (this.fail) throw new Error('fixture completion failed')
    this.completions.push(input)
  }
}

async function swapFixtures() {
  const gate = new FixtureGate()
  const lifecycle = new FixtureLifecycle()
  app.container.swap(RegistrationGate, () => gate)
  app.container.swap(RegistrationLifecycle, () => lifecycle)
  return { gate, lifecycle }
}

function signupPayload(email: string, extra: Record<string, unknown> = {}) {
  return {
    fullName: 'Completion User',
    email,
    password: PASSWORD,
    passwordConfirmation: PASSWORD,
    ageConfirmed: true,
    ...extra,
  }
}

async function seedAdmin() {
  return User.create({
    fullName: 'Instance Admin',
    email: 'completion-admin@test.local',
    password: PASSWORD,
    role: 'instance_admin',
  })
}

test.group('Registration completion (K144)', (group) => {
  group.tap((t) => t.timeout(30_000))
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())
  group.each.setup(async () => {
    await limiter.clear()
    return () => limiter.clear()
  })

  test('AC1: web and API deliver the same token to completion', async ({
    assert,
    cleanup,
    client,
  }) => {
    await seedAdmin()
    const { lifecycle } = await swapFixtures()
    cleanup(() => {
      app.container.restore(RegistrationGate)
      app.container.restore(RegistrationLifecycle)
    })

    const form = await client.get(`/signup?token=${TOKEN}`).withInertia()
    form.assertStatus(200)
    form.assertInertiaComponent('auth/signup')
    assert.equal(form.inertiaProps.token, TOKEN)

    const web = await client
      .post('/signup')
      .form(signupPayload('web-completion@test.local', { token: TOKEN }))
      .withCsrfToken()
      .redirects(0)
    web.assertStatus(302)

    const apiResponse = await api(client, 'post', '/api/v1/auth/signup', {
      json: signupPayload('api-completion@test.local', { token: TOKEN }),
    })
    apiResponse.assertStatus(200)

    assert.lengthOf(lifecycle.completions, 2)
    assert.equal(lifecycle.completions[0].token, TOKEN)
    assert.equal(lifecycle.completions[0].via, 'dashboard')
    assert.equal(lifecycle.completions[1].token, TOKEN)
    assert.equal(lifecycle.completions[1].via, 'app')
    assert.notEqual(lifecycle.completions[0].user.id, lifecycle.completions[1].user.id)
  })

  test('AC2: duplicate or rejected registration has no successful callback', async ({
    assert,
    cleanup,
  }) => {
    const admin = await seedAdmin()
    const { lifecycle } = await swapFixtures()
    cleanup(() => {
      app.container.restore(RegistrationGate)
      app.container.restore(RegistrationLifecycle)
    })
    const service = await app.container.make(AccountService)

    await assert.rejects(
      () =>
        service.register({
          fullName: 'Rejected',
          email: 'rejected@test.local',
          password: PASSWORD,
          ageConfirmed: true,
        }),
      RegistrationClosedException
    )

    await assert.rejects(
      () =>
        service.register({
          fullName: 'Duplicate',
          email: admin.email,
          password: PASSWORD,
          ageConfirmed: true,
          token: TOKEN,
        }),
      EmailAlreadyRegisteredException
    )

    assert.deepEqual(lifecycle.completions, [])
  })

  test('AC3: completion failure rolls back user creation', async ({ assert, cleanup }) => {
    await seedAdmin()
    const { lifecycle } = await swapFixtures()
    lifecycle.fail = true
    cleanup(() => {
      app.container.restore(RegistrationGate)
      app.container.restore(RegistrationLifecycle)
    })
    const service = await app.container.make(AccountService)

    await assert.rejects(
      () =>
        service.register({
          fullName: 'Rolled Back',
          email: 'rolled-back@test.local',
          password: PASSWORD,
          ageConfirmed: true,
          token: TOKEN,
        }),
      /fixture completion failed/
    )
    assert.isNull(await User.findBy('email', 'rolled-back@test.local'))
  })

  test('AC4: first account bypasses the gate; closed instance keeps the form closed by default', async ({
    assert,
    cleanup,
    client,
  }) => {
    const { gate } = await swapFixtures()
    cleanup(() => {
      app.container.restore(RegistrationGate)
      app.container.restore(RegistrationLifecycle)
    })
    const service = await app.container.make(AccountService)

    const first = await service.register({
      fullName: 'First Admin',
      email: 'first-completion-admin@test.local',
      password: PASSWORD,
      ageConfirmed: true,
    })
    if (first.status !== 'created') throw new Error('expected created registration')
    assert.equal(first.user.role, 'instance_admin')
    assert.equal(gate.calls, 0)

    // Restore the standalone default lifecycle: a token alone must not open
    // ordinary closed registration.
    app.container.restore(RegistrationLifecycle)
    const closed = await client.get(`/signup?token=${TOKEN}`).redirects(0)
    closed.assertStatus(302)
    closed.assertHeader('location', '/login')
  })
})
