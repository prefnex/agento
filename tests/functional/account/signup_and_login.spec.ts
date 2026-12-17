import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'

test.group('Sign-up and sign-in with a UUID user id (K001)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('signing up creates the user and stores its UUID in the session', async ({
    client,
    assert,
  }) => {
    const response = await client
      .post('/signup')
      .form({
        fullName: 'New User',
        email: 'new@example.com',
        password: 'secret-password',
        passwordConfirmation: 'secret-password',
        ageConfirmed: true,
      })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/dashboard')

    const user = await User.findByOrFail('email', 'new@example.com')
    // K014: the first account on an empty instance is the instance admin
    assert.equal(user.role, 'instance_admin')
    // `auth_web` is the `web` guard's session key
    response.assertSession('auth_web', user.id)
  })

  test('signing in stores the existing user UUID in the session', async ({ client }) => {
    const user = await User.create({ email: 'login@example.com', password: 'secret-password' })

    const response = await client
      .post('/login')
      .form({ email: 'login@example.com', password: 'secret-password' })
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/dashboard')
    response.assertSession('auth_web', user.id)
  })
})
