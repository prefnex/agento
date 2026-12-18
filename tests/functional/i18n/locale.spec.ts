import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import User from '#models/user'
import DeviceService from '#services/account/device_service'

/**
 * The `locale` cookie is a plain, unencoded cookie (like `app_theme`), so
 * it is written to the request cookie jar directly. The test client's
 * `cookie()` helper signs values, which the server would rightly ignore.
 */
function withRawLocaleCookie<
  T extends { cookiesJar: Record<string, { name: string; value: unknown }> },
>(request: T, value: string): T {
  request.cookiesJar['locale'] = { name: 'locale', value }
  return request
}

test('AC1: without a cookie, Accept-Language ar renders Arabic attributes and fr or none render English', async ({
  assert,
  client,
}) => {
  const none = await client.get('/')
  none.assertStatus(200)
  assert.include(none.text(), '<html lang="en" dir="ltr"')

  const unsupported = await client.get('/').header('Accept-Language', 'fr')
  unsupported.assertStatus(200)
  assert.include(unsupported.text(), '<html lang="en" dir="ltr"')

  const arabic = await client.get('/').header('Accept-Language', 'ar')
  arabic.assertStatus(200)
  assert.include(arabic.text(), '<html lang="ar" dir="rtl"')
})

test('AC2: the locale cookie beats Accept-Language and an unsupported cookie is ignored', async ({
  assert,
  client,
}) => {
  const cookieWins = await withRawLocaleCookie(
    client.get('/').header('Accept-Language', 'en'),
    'ar'
  )
  const cookieWinsResponse = await cookieWins
  cookieWinsResponse.assertStatus(200)
  assert.include(cookieWinsResponse.text(), '<html lang="ar" dir="rtl"')

  const unsupportedCookie = await withRawLocaleCookie(
    client.get('/').header('Accept-Language', 'ar'),
    'fr'
  )
  unsupportedCookie.assertStatus(200)
  assert.include(unsupportedCookie.text(), '<html lang="ar" dir="rtl"')

  const unsupportedWithEnglish = await withRawLocaleCookie(
    client.get('/').header('Accept-Language', 'en'),
    'fr'
  )
  unsupportedWithEnglish.assertStatus(200)
  assert.include(unsupportedWithEnglish.text(), '<html lang="en" dir="ltr"')
})

test('AC3: POST /locale sets the locale cookie and redirects back; an invalid value fails validation', async ({
  assert,
  client,
}) => {
  const response = await client.post('/locale').form({ locale: 'ar' }).withCsrfToken().redirects(0)

  response.assertStatus(302)
  const setCookie = response.header('set-cookie') as unknown as string[]
  assert.isTrue(
    setCookie.some((cookie) => cookie.startsWith('locale=ar;')),
    `expected a locale=ar cookie, got ${JSON.stringify(setCookie)}`
  )

  const invalid = await client.post('/locale').form({ locale: 'fr' }).withCsrfToken().redirects(0)

  invalid.assertStatus(302)
  invalid.assertCookieMissing('locale')
  assert.property(invalid.flashMessage('inputErrorsBag'), 'locale')
})

test('AC4: shared Inertia messages hold only common keys on a standard visit', async ({
  assert,
  client,
}) => {
  const homeRequest = withRawLocaleCookie(client.get('/').header('Accept-Language', 'en'), 'en')
  const home = await homeRequest.withInertia()
  home.assertStatus(200)
  home.assertInertiaComponent('home')

  const homeMessages = home.inertiaProps.messages as Record<string, string>
  assert.isObject(homeMessages)
  for (const key of Object.keys(homeMessages)) {
    assert.isTrue(key.startsWith('common.'), `unexpected message key ${key}`)
  }
  assert.equal(homeMessages['common.languages.ar'], 'العربية')
})

test('AC9: a validation failure flashes the translated E_VALIDATION_ERROR message in both languages', async ({
  assert,
  client,
}) => {
  const english = await withRawLocaleCookie(
    client
      .post('/locale')
      .form({ locale: 'xx' })
      .withCsrfToken()
      .header('Accept-Language', 'en')
      .redirects(0),
    'en'
  )
  english.assertStatus(302)
  assert.deepEqual(english.flashMessage('errorsBag'), {
    E_VALIDATION_ERROR: 'The form could not be saved. Please check the errors below.',
  })

  const arabic = await withRawLocaleCookie(
    client
      .post('/locale')
      .form({ locale: 'xx' })
      .withCsrfToken()
      .header('Accept-Language', 'ar')
      .redirects(0),
    'ar'
  )
  arabic.assertStatus(302)
  assert.deepEqual(arabic.flashMessage('errorsBag'), {
    E_VALIDATION_ERROR: 'تعذر حفظ النموذج. يرجى التحقق من الأخطاء أدناه.',
  })
})

test('AC7: a validation error is returned in the request language', async ({ assert, client }) => {
  const failed = await client
    .post('/locale')
    .form({ locale: 'xx' })
    .withCsrfToken()
    .header('Accept-Language', 'ar')
    .redirects(0)

  failed.assertStatus(302)
  assert.deepEqual(failed.flashMessage('inputErrorsBag'), {
    locale: ['القيمة المختارة لحقل اللغة غير صالحة'],
  })
})

async function authSessionFor(
  user: User,
  extra: Record<string, string | number> = {}
): Promise<Record<string, string | number>> {
  const devices = await app.container.make(DeviceService)
  const deviceId = await devices.registerSignIn(user.id, { userAgent: null, ip: null })
  return { auth_web: user.id, deviceId, ...extra }
}

async function createLocaleUser(email: string, locale: 'ar' | 'en' = 'en'): Promise<User> {
  return User.create({
    fullName: 'Locale User',
    email,
    password: 'secret-password',
    locale,
    timezone: 'UTC',
  })
}

test.group('Locale switcher persists to the account (K029)', (group) => {
  group.each.setup(() => testUtils.db().wrapInGlobalTransaction())

  test('K029 AC1: signed-in POST /locale persists users.locale and renders the new language', async ({
    assert,
    client,
  }) => {
    const user = await createLocaleUser('k029-ac1@test.local', 'en')

    const response = await client
      .post('/locale')
      .withSession(await authSessionFor(user))
      .form({ locale: 'ar' })
      .withCsrfToken()
      .header('referer', '/')
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/')
    const setCookie = response.header('set-cookie') as unknown as string[]
    assert.isTrue(
      setCookie.some((cookie) => cookie.startsWith('locale=ar;')),
      `expected a locale=ar cookie, got ${JSON.stringify(setCookie)}`
    )

    await user.refresh()
    assert.equal(user.locale, 'ar')

    // The stored account locale wins over an opposing cookie (silent_auth),
    // so Arabic here proves the DB-backed value, not the cookie just set.
    const rendered = await withRawLocaleCookie(
      client.get('/').withSession(await authSessionFor(user)),
      'en'
    )
    rendered.assertStatus(200)
    assert.include(rendered.text(), '<html lang="ar" dir="rtl"')
  })

  test('K029 AC2: the switch persists across a fresh sign-in/device and matches Settings → Account', async ({
    assert,
    client,
  }) => {
    const user = await createLocaleUser('k029-ac2@test.local', 'en')

    const response = await client
      .post('/locale')
      .withSession(await authSessionFor(user))
      .form({ locale: 'ar' })
      .withCsrfToken()
      .header('referer', '/')
      .redirects(0)
    response.assertStatus(302)

    // A fresh session (new device registration) with an English cookie and
    // Accept-Language still renders Arabic from the stored account locale.
    const freshSession = await authSessionFor(user)
    const home = await withRawLocaleCookie(
      client.get('/').withSession(freshSession).header('Accept-Language', 'en'),
      'en'
    )
    home.assertStatus(200)
    assert.include(home.text(), '<html lang="ar" dir="rtl"')

    const settings = await client.get('/settings/account').withSession(freshSession).withInertia()
    settings.assertStatus(200)
    settings.assertInertiaComponent('dashboard')
    assert.equal(settings.inertiaProps.settingsSection, 'account')
    assert.equal(settings.inertiaProps.locale, 'ar')

    await user.refresh()
    assert.equal(user.locale, 'ar')
  })

  test('K029 AC3: guest POST /locale sets the cookie only and touches no user row', async ({
    assert,
    client,
  }) => {
    const bystander = await createLocaleUser('k029-ac3@test.local', 'en')

    const response = await client
      .post('/locale')
      .form({ locale: 'ar' })
      .withCsrfToken()
      .header('referer', '/')
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/')
    const setCookie = response.header('set-cookie') as unknown as string[]
    assert.isTrue(
      setCookie.some((cookie) => cookie.startsWith('locale=ar;')),
      `expected a locale=ar cookie, got ${JSON.stringify(setCookie)}`
    )

    await bystander.refresh()
    assert.equal(bystander.locale, 'en')

    const rendered = await withRawLocaleCookie(client.get('/'), 'ar')
    rendered.assertStatus(200)
    assert.include(rendered.text(), '<html lang="ar" dir="rtl"')
  })

  test('K029 AC4: invalid locale for a signed-in user fails validation with no DB write', async ({
    assert,
    client,
  }) => {
    const user = await createLocaleUser('k029-ac4@test.local', 'en')

    const response = await client
      .post('/locale')
      .withSession(await authSessionFor(user))
      .form({ locale: 'fr' })
      .withCsrfToken()
      .header('referer', '/')
      .redirects(0)

    response.assertStatus(302)
    response.assertHeader('location', '/')
    response.assertCookieMissing('locale')
    assert.property(response.flashMessage('inputErrorsBag'), 'locale')

    await user.refresh()
    assert.equal(user.locale, 'en')
  })
})
