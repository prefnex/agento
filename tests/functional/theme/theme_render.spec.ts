import { test } from '@japa/runner'

/**
 * The `app_theme` cookie is a plain, unencoded cookie (like `locale`), so
 * it is written to the request cookie jar directly.
 */
function withRawThemeCookie<
  T extends { cookiesJar: Record<string, { name: string; value: unknown }> },
>(request: T, value: string): T {
  request.cookiesJar['app_theme'] = { name: 'app_theme', value }
  return request
}

test('AC2: <html> carries the theme attributes, variables, lang and dir on the first response', async ({
  assert,
  client,
}) => {
  const dark = await withRawThemeCookie(client.get('/'), 'dark')
  const response = await dark
  response.assertStatus(200)

  const html = response.text()
  assert.include(html, '<html lang="en" dir="ltr"')
  assert.include(html, 'data-mode="dark"')
  assert.include(html, 'data-scheme="dark"')
  assert.include(html, 'data-accent="blue"')
  assert.include(html, 'data-glass="on"')
  assert.include(html, '--radius-density:1')
  assert.include(html, '--spacing-density:1')
  assert.include(html, '--app-font:')
  assert.include(html, 'IBM Plex Sans Arabic')
  assert.isFalse(html.includes('data-theme='))

  const inertia = await withRawThemeCookie(client.get('/'), 'dark').withInertia()
  inertia.assertStatus(200)
  const preferences = inertia.inertiaProps.preferences as Record<string, unknown>
  assert.equal(preferences.mode, 'dark')
  assert.equal(preferences.scheme, 'dark')
  assert.equal(preferences.accent, 'blue')
  assert.equal(preferences.preset, 'soft')
  assert.equal(preferences.glass, 'on')
  assert.isUndefined(preferences.theme)
})

test('AC2: with app_theme=system the no-flash script is present before the stylesheet', async ({
  assert,
  client,
}) => {
  const system = await withRawThemeCookie(client.get('/'), 'system')
  const response = await system
  response.assertStatus(200)

  const html = response.text()
  assert.include(html, 'data-mode="system"')
  assert.include(html, 'data-scheme="light"')

  const scriptIndex = html.indexOf("matchMedia('(prefers-color-scheme: dark)')")
  assert.isTrue(scriptIndex !== -1, 'no-flash system script is missing')

  const stylesheetIndex = html.indexOf('rel="stylesheet"')
  if (stylesheetIndex !== -1) {
    assert.isTrue(scriptIndex < stylesheetIndex, 'script must run before any stylesheet')
  }

  const viteIndex = html.indexOf('inertia/app.tsx')
  if (viteIndex !== -1) {
    assert.isTrue(scriptIndex < viteIndex, 'script must run before the Vite entry')
  }
})

test('AC5: no font or asset from an outside host', async ({ assert, client }) => {
  const response = await client.get('/')
  response.assertStatus(200)

  const head = response.text().split('</head>')[0] ?? ''
  assert.isFalse(/https?:\/\//.test(head), 'the document head references an outside host')
})
