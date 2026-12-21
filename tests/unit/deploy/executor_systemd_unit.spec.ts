import { test } from '@japa/runner'
import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'

async function readExecutorUnitLines(): Promise<string[]> {
  const unit = await readFile(app.makePath('deploy/systemd/agento-executor.service'), 'utf8')
  return unit.split(/\r?\n/)
}

test.group('Executor systemd unit (K079)', () => {
  test('executor unit never loads the app .env (EX-11)', async ({ assert }) => {
    const lines = await readExecutorUnitLines()
    const environmentFiles = lines.filter((line) => line.startsWith('EnvironmentFile='))
    assert.lengthOf(environmentFiles, 1)
    assert.equal(environmentFiles[0], 'EnvironmentFile=/opt/agento/shared/executor.env')
    for (const line of environmentFiles) {
      assert.notInclude(line, '/opt/agento/shared/.env')
    }
  })

  test('executor unit runs as agento-exec, not the app user (EX-11)', async ({ assert }) => {
    const lines = await readExecutorUnitLines()
    assert.isTrue(lines.includes('User=agento-exec'))
    assert.isTrue(lines.includes('Group=agento-exec'))
    assert.isFalse(lines.includes('User=agento'))
    assert.isFalse(lines.includes('Group=agento'))
  })

  test('executor unit hides the app .env and the system (EX-11)', async ({ assert }) => {
    const lines = await readExecutorUnitLines()
    assert.isTrue(lines.includes('ProtectSystem=strict'))
    assert.isTrue(lines.includes('ProtectHome=true'))
    assert.isTrue(lines.includes('InaccessiblePaths=/opt/agento/shared/.env'))
    assert.isTrue(lines.includes('NoNewPrivileges=true'))
  })

  test('executor unit depends on the exec Redis, not the main one (EX-12)', async ({ assert }) => {
    const lines = await readExecutorUnitLines()
    const unit = lines.join('\n')
    assert.include(unit, 'redis-server@exec.service')
    assert.notInclude(unit, 'redis-server.service')
  })
})
