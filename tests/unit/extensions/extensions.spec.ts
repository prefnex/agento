import { test } from '@japa/runner'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import app from '@adonisjs/core/services/app'
import UsageGate from '#contracts/extensions/usage_gate'
import RuntimeState from '#contracts/extensions/runtime_state'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import ExtensionsProvider from '#providers/extensions_provider'
import { parseExtensionPackages } from '#config/extensions'

test.group('Extension points and loader (K010)', () => {
  test('AC1: the twelve contracts exist with no plan, price or Cloud wording', async ({ assert }) => {
    const dir = app.makePath('app/contracts/extensions')
    const entries = await readdir(dir)
    const files = entries.sort()

    assert.deepEqual(files, [
      'admin_extensions.ts',
      'instance_administration.ts',
      'provider_policy.ts',
      'registration_gate.ts',
      'registration_lifecycle.ts',
      'resource_limits.ts',
      'resource_policy.ts',
      'runtime_state.ts',
      'usage_gate.ts',
      'usage_lifecycle.ts',
      'usage_recorder.ts',
      'web_extensions.ts',
    ])

    const forbidden = /\b(plan|plans|price|pricing|billing|subscription|cloud)\b/i
    for (const file of files) {
      const source = await readFile(join(dir, file), 'utf8')
      assert.isFalse(forbidden.test(source), `${file} contains forbidden wording`)
      assert.include(source, 'EXT-30', `${file} must state contract stability`)
      assert.include(source, 'EXT-32', `${file} must note changelog requirement`)
    }

    const usageGate = await readFile(join(dir, 'usage_gate.ts'), 'utf8')
    assert.include(usageGate, 'EXT-11')
  })

  test('AC2: without extensions configured, built-in defaults resolve from container', async ({
    assert,
  }) => {
    assert.deepEqual(parseExtensionPackages(undefined), [])
    assert.deepEqual(parseExtensionPackages(' ,  , '), [])
    assert.deepEqual(parseExtensionPackages(' ext-a , ext-b, ext-a '), ['ext-a', 'ext-b'])

    const usageGate = await app.container.make(UsageGate)
    const decision = await usageGate.check({
      actor: { userId: '01900000-0000-7000-8000-000000000001', via: 'channel' },
      operation: 'ai',
    })
    assert.deepEqual(decision, { allowed: true })

    const adminExtensions = await app.container.make(AdminExtensions)
    const pages = await adminExtensions.pages({
      userId: '01900000-0000-7000-8000-000000000001',
      via: 'admin',
    })
    assert.deepEqual(pages, [])

    const runtimeState = await app.container.make(RuntimeState)
    const state = await runtimeState.getState()
    assert.equal(state.readiness, 'accepting')
    assert.isTrue(state.acceptingIntake)
  })

  test('AC3: configured fixture extension overrides UsageGate and registers its migrations path', async ({
    assert,
    cleanup,
  }) => {
    const fixtureUrl = pathToFileURL(app.makePath('tests/fixtures/test_extension/index.ts')).href
    const expectedMigrationPath = 'tests/fixtures/test_extension/migrations'
    const dbConfig = app.config.get<{
      connection: string
      connections: Record<string, { migrations: { paths: string[] } }>
    }>('database')
    const originalPaths = [...dbConfig.connections[dbConfig.connection].migrations.paths]
    const originalUsageGate = await app.container.make(UsageGate)

    cleanup(async () => {
      app.container.singleton(UsageGate, () => originalUsageGate)
      dbConfig.connections[dbConfig.connection].migrations.paths = originalPaths
    })

    const provider = new ExtensionsProvider(app, [fixtureUrl])
    provider.register()
    await provider.boot()

    const gate = await app.container.make(UsageGate)
    const decision = await gate.check({
      actor: { userId: '01900000-0000-7000-8000-000000000001', via: 'channel' },
      operation: 'ai',
    })
    assert.deepEqual(decision, { allowed: false, reasonCode: 'fixture.limit_reached' })

    const migrationPaths = dbConfig.connections[dbConfig.connection].migrations.paths
    assert.include(migrationPaths, expectedMigrationPath)
    // Verify Lucid's URL resolution (`new URL(dir, app.appRoot)`) succeeds on Windows and POSIX
    assert.equal(
      fileURLToPath(new URL(expectedMigrationPath, app.appRoot)),
      app.makePath('tests/fixtures/test_extension/migrations')
    )

    await provider.shutdown()
  })

  test('AC4: a configured extension that cannot be imported stops boot with an error naming it', async ({
    assert,
  }) => {
    const missingPkg = '@agento-test/does-not-exist-extension'
    const provider = new ExtensionsProvider(app, [missingPkg])

    await assert.rejects(
      async () => provider.boot(),
      new RegExp(`Failed to load extension "${missingPkg}"`)
    )
  })

  test('AC6: CHANGELOG.md records the extension contracts', async ({ assert }) => {
    const changelog = await readFile(app.makePath('CHANGELOG.md'), 'utf8')
    for (const contract of [
      'UsageGate',
      'UsageRecorder',
      'UsageLifecycle',
      'RegistrationGate',
      'RegistrationLifecycle',
      'ResourceLimits',
      'ResourcePolicy',
      'AdminExtensions',
      'WebExtensions',
      'RuntimeState',
    ]) {
      assert.include(changelog, contract)
    }
  })

  test('K010-R6: start and ready of a loaded extension run, and an error in them names the package', async ({
    assert,
    cleanup,
  }) => {
    const originalUsageGate = await app.container.make(UsageGate)
    const originalAdminExtensions = await app.container.make(AdminExtensions)

    cleanup(async () => {
      app.container.singleton(UsageGate, () => originalUsageGate)
      app.container.singleton(AdminExtensions, () => originalAdminExtensions)
    })

    const lifecycleUrl = pathToFileURL(
      app.makePath('tests/fixtures/lifecycle_extension/index.ts')
    ).href
    const lifecycleModule = (await import(lifecycleUrl)) as { lifecycleCalls: string[] }
    lifecycleModule.lifecycleCalls.length = 0

    const provider = new ExtensionsProvider(app, [lifecycleUrl])
    provider.register()
    await provider.boot()
    await provider.start()
    await provider.ready()

    assert.deepEqual(lifecycleModule.lifecycleCalls, ['register', 'boot', 'start', 'ready'])
    await provider.shutdown()

    const throwingUrl = pathToFileURL(
      app.makePath('tests/fixtures/throwing_extension/index.ts')
    ).href
    const throwingProvider = new ExtensionsProvider(app, [throwingUrl])
    await throwingProvider.boot()

    await assert.rejects(
      async () => throwingProvider.ready(),
      new RegExp(`Failed to load extension "${throwingUrl}"`)
    )
  })

  test("K010-R7: an extension's migrations path keeps the core's default path when none is configured", async ({
    assert,
    cleanup,
  }) => {
    const fixtureUrl = pathToFileURL(app.makePath('tests/fixtures/test_extension/index.ts')).href
    const expectedMigrationPath = 'tests/fixtures/test_extension/migrations'
    const dbConfig = app.config.get<{
      connection: string
      connections: Record<string, { migrations: { paths?: string[] } }>
    }>('database')
    const connectionConfig = dbConfig.connections[dbConfig.connection]
    const originalPaths = connectionConfig.migrations.paths
      ? [...connectionConfig.migrations.paths]
      : undefined
    const originalUsageGate = await app.container.make(UsageGate)

    cleanup(async () => {
      app.container.singleton(UsageGate, () => originalUsageGate)
      connectionConfig.migrations.paths = originalPaths
    })

    delete connectionConfig.migrations.paths

    const provider = new ExtensionsProvider(app, [fixtureUrl])
    provider.register()
    await provider.boot()

    const migrationPaths: string[] = connectionConfig.migrations.paths ?? []
    const coreDefault =
      app.relativePath(app.migrationsPath()).replaceAll('\\', '/') || 'database/migrations'

    assert.include(migrationPaths, coreDefault)
    assert.include(migrationPaths, expectedMigrationPath)
    assert.isTrue(
      migrationPaths.indexOf(coreDefault) < migrationPaths.indexOf(expectedMigrationPath)
    )

    await provider.shutdown()
  })
})
