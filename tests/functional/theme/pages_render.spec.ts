import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import app from '@adonisjs/core/services/app'
import i18nManager from '@adonisjs/i18n/services/main'
import User from '#models/user'
import DeviceService from '#services/account/device_service'
import HttpExceptionHandler from '#exceptions/handler'
import RegistrationSettingsService from '#services/settings/registration_settings_service'

/**
 * The `locale` cookie is a plain, unencoded cookie, so it is written to the
 * request cookie jar directly (the test client's `cookie()` helper signs
 * values, which the server would rightly ignore).
 */
function withRawLocaleCookie<
  T extends { cookiesJar: Record<string, { name: string; value: unknown }> },
>(request: T, value: string): T {
  request.cookiesJar['locale'] = { name: 'locale', value }
  return request
}

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

test.group('Pages render localized (K009)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  for (const lang of ['ar', 'en'] as const) {
    const dir = lang === 'ar' ? 'rtl' : 'ltr'

    test(`AC4: sign-in, sign-up, dashboard, home, 404 and 500 render in ${lang} (${dir}) with no hard-coded text`, async ({
      assert,
      client,
    }) => {
      const dashboardUser = await User.create({
        fullName: 'Render User',
        email: `render-${lang}@example.com`,
        password: 'secret-password',
        // K014: `user.locale` has top priority for logged-in requests.
        locale: lang,
      })

      // K014: registration is closed by default once a user exists, so the
      // sign-up page only renders while registration is open.
      const registrationSettings = await app.container.make(RegistrationSettingsService)
      await registrationSettings.setOpen({ userId: dashboardUser.id, via: 'admin' }, true)

      const pages: Array<{
        url: string
        component: string
        namespace: string
        loginAs?: boolean
        status?: number
      }> = [
        { url: '/', component: 'home', namespace: 'home.' },
        { url: '/login', component: 'auth/login', namespace: 'auth.' },
        { url: '/signup', component: 'auth/signup', namespace: 'auth.' },
        // `/dashboard` redirects to the chats home (owner decision, 2026-12-21).
        { url: '/chats', component: 'chats/index', namespace: 'conversations.', loginAs: true },
        { url: '/no-such-page', component: 'errors/not_found', namespace: 'errors.', status: 404 },
      ]

      const dashboardSession = await authSessionFor(dashboardUser)

      for (const page of pages) {
        const build = () => {
          const request = client.get(page.url).header('Accept-Language', lang)
          return page.loginAs ? request.withSession(dashboardSession) : request
        }

        const html = await build()
        html.assertStatus(page.status ?? 200)
        assert.include(
          html.text(),
          `<html lang="${lang}" dir="${dir}"`,
          `${page.url} should render lang=${lang} dir=${dir}`
        )

        const response = await build().withInertia()
        response.assertStatus(page.status ?? 200)
        response.assertInertiaComponent(page.component)

        const pageMessages = response.inertiaProps.pageMessages as Record<string, string>
        assert.isObject(pageMessages, `${page.url} should carry pageMessages`)
        assert.isNotEmpty(Object.keys(pageMessages), `${page.url} pageMessages should not be empty`)
        for (const key of Object.keys(pageMessages)) {
          assert.isTrue(
            key.startsWith(page.namespace),
            `${page.url} unexpected pageMessage key ${key}`
          )
        }
      }

      /**
       * No route throws a 500 on purpose, so the 500 page is verified
       * through the exception handler's own status-page renderer with a
       * real localized i18n instance and a stubbed inertia render.
       */
      const handler = new HttpExceptionHandler()
      const statusPages = (
        handler as unknown as {
          statusPages: Record<
            string,
            (
              error: unknown,
              ctx: unknown
            ) => Promise<{ component: string; props: Record<string, unknown> } | unknown>
          >
        }
      ).statusPages

      for (const locale of ['ar', 'en'] as const) {
        let captured: { component: string; props: Record<string, unknown> } | undefined
        const ctx = {
          i18n: i18nManager.locale(locale),
          request: { id: () => `req-${locale}` },
          inertia: {
            render: async (component: string, props: Record<string, unknown>) => {
              captured = { component, props }
              return captured
            },
          },
        }

        await statusPages['500..599'](new Error('boom'), ctx)
        assert.equal(captured?.component, 'errors/server_error')
        assert.equal(captured?.props.requestId, `req-${locale}`)
        const messages = captured?.props.pageMessages as Record<string, string>
        assert.isObject(messages)
        for (const key of Object.keys(messages)) {
          assert.isTrue(key.startsWith('errors.'), `unexpected 500 pageMessage key ${key}`)
        }
        assert.isTrue('errors.pages.server_error.title' in messages)
      }
    })
  }

  test('K013-AC2: the landing page renders the hero, the three points and the closing line in both languages', async ({
    assert,
    client,
  }) => {
    const expected: Record<'ar' | 'en', { background: string; closing: string }> = {
      en: {
        background: 'Works in the background',
        closing: 'Ready to meet your personal assistant?',
      },
      ar: {
        background: 'يعمل في الخلفية',
        closing: 'جاهز لتبدأ مع مساعدك الشخصي؟',
      },
    }

    for (const lang of ['en', 'ar'] as const) {
      const response = await withRawLocaleCookie(client.get('/'), lang).withInertia()
      response.assertStatus(200)
      response.assertInertiaComponent('home')

      const pageMessages = response.inertiaProps.pageMessages as Record<string, string>
      assert.isObject(pageMessages, `/ should carry pageMessages in ${lang}`)
      assert.equal(
        pageMessages['home.points.background.title'],
        expected[lang].background,
        `home.points.background.title should render in ${lang}`
      )
      assert.equal(
        pageMessages['home.closing.title'],
        expected[lang].closing,
        `home.closing.title should render in ${lang}`
      )
    }
  })

  test('K009-R1: each language is named in its own language in the shared messages', async ({
    assert,
    client,
  }) => {
    for (const lang of ['en', 'ar'] as const) {
      const response = await client.get('/login').header('Accept-Language', lang).withInertia()
      response.assertStatus(200)
      response.assertInertiaComponent('auth/login')

      const messages = response.inertiaProps.messages as Record<string, string>
      assert.equal(messages['common.languages.ar'], 'العربية', `on a ${lang} page`)
      assert.equal(messages['common.languages.en'], 'English', `on a ${lang} page`)
    }
  })
})
