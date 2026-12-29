import { test } from '@japa/runner'
import { appUrl } from '#config/app'

// An IP, because Vite's dev middleware answers 403 to unknown host names.
const PROXIED_HOST = '127.0.0.1:1'

test.group('redirect().back() behind a proxy that rewrites Host', () => {
  test('returns to the page when the referer is on the APP_URL host', async ({ client }) => {
    const referer = new URL('/login', appUrl).href
    const response = await client
      .post('/login')
      .header('host', PROXIED_HOST)
      .header('referer', referer)
      .form({})
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', referer)
  })

  test('falls back to the home page for a foreign referer', async ({ client }) => {
    const response = await client
      .post('/login')
      .header('host', PROXIED_HOST)
      .header('referer', 'https://evil.example.com/login')
      .form({})
      .withCsrfToken()
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/')
  })
})
