import { test } from '@japa/runner'
import { resolveSecureCookie } from '#config/session'

test.group('Session cookie secure derivation (IAM-01)', () => {
  test('enables secure cookies for https APP_URL in production', ({ assert }) => {
    assert.isTrue(
      resolveSecureCookie({
        inProduction: true,
        appUrl: 'https://agento.example.com',
      })
    )
  })

  test('disables secure cookies for http IP:PORT APP_URL in production', ({ assert }) => {
    assert.isFalse(
      resolveSecureCookie({
        inProduction: true,
        appUrl: 'http://203.0.113.10:3333',
      })
    )
  })

  test('disables secure cookies outside production when unset', ({ assert }) => {
    assert.isFalse(
      resolveSecureCookie({
        inProduction: false,
        appUrl: 'https://agento.test',
      })
    )
  })

  test('honors explicit SESSION_SECURE_COOKIE override', ({ assert }) => {
    assert.isTrue(
      resolveSecureCookie({
        explicit: true,
        inProduction: true,
        appUrl: 'http://203.0.113.10:3333',
      })
    )
    assert.isFalse(
      resolveSecureCookie({
        explicit: false,
        inProduction: true,
        appUrl: 'https://agento.example.com',
      })
    )
  })
})
