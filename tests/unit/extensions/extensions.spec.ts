import { test } from '@japa/runner'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import app from '@adonisjs/core/services/app'
import UsageGate from '#contracts/extensions/usage_gate'
import AdminExtensions from '#contracts/extensions/admin_extensions'
import ExtensionsProvider from '#providers/extensions_provider'
import { parseExtensionPackages } from '#config/extensions'

test.group('Extension points and loader (K010)', () => {
  test('AC1: the five contracts exist with no plan, price or Cloud wording', async ({ assert }) => {
    const dir = app.makePath('app/contracts/extensions')
    const entries = await readdir(dir)
    const files = entries.sort()

    assert.deepEqual(files, [
      'admin_extensions.ts',
      'registration_gate.ts',
      'resource_limits.ts',
      'usage_gate.ts',
      'usage_recorder.ts',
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

  test('AC6: CHANGELOG.md records the five extension contracts', async ({ assert }) => {
    const changelog = await readFile(app.makePath('CHANGELOG.md'), 'utf8')
    for (const contract of [
      'UsageGate',
      'UsageRecorder',
      'RegistrationGate',
      'ResourceLimits',
      'AdminExtensions',
    ]) {
      assert.include(changelog, contract)
    }
  })
})
