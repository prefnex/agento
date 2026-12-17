import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import KeyProvider from '#contracts/key_provider'
import keysConfig from '#config/keys'
import KeyUnwrapFailedException from '#exceptions/key_unwrap_failed_exception'
import EnvKeyProvider from '#integrations/keys/env_key_provider'
import FileKeyProvider from '#integrations/keys/file_key_provider'

const appRoot = fileURLToPath(new URL('../../../', import.meta.url))

function randomKeyBase64(bytes = 32): string {
  return randomBytes(bytes).toString('base64')
}

async function removeTree(path: string): Promise<void> {
  // Deleting entries needs write+execute on the directory (0o700);
  // 0o600 would strip execute and make unlinking children fail with
  // EACCES on POSIX. File modes do not govern deletion.
  await chmod(path, 0o700).catch(() => undefined)
  await rm(path, { recursive: true, force: true })
}

async function makeKeyFileDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'agento-keys-'))
}

async function writeKeyFile(file: string, encoded: string): Promise<void> {
  await writeFile(file, encoded)
  // 0400 so the POSIX mode check passes; a no-op for content on Windows.
  await chmod(file, 0o400).catch(() => undefined)
}

async function spawnServerBoot(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ['--import=@poppinss/ts-exec', 'bin/server.ts'], {
    cwd: appRoot,
    env,
  })

  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })

  const exitCode = await new Promise<number | null>((resolve) => {
    const killTimer = setTimeout(() => child.kill('SIGKILL'), 20000)
    child.on('close', (code) => {
      clearTimeout(killTimer)
      resolve(code)
    })
  })

  return { exitCode, output }
}

async function spawnAceGenerate(pathArg: string) {
  const child = spawn(process.execPath, ['ace.js', 'master-key:generate', '--path', pathArg], {
    cwd: appRoot,
    env: process.env,
  })

  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })

  const exitCode = await new Promise<number | null>((resolve) => {
    const killTimer = setTimeout(() => child.kill('SIGKILL'), 20000)
    child.on('close', (code) => {
      clearTimeout(killTimer)
      resolve(code)
    })
  })

  return { exitCode, output }
}

function childBootEnv(emptyDir: string, overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const platformEnv: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'SystemRoot',
    'windir',
    'LOCALAPPDATA',
    'APPDATA',
    'USERPROFILE',
    'TEMP',
    'TMP',
    'HOME',
  ]) {
    if (process.env[key] !== undefined) {
      platformEnv[key] = process.env[key]
    }
  }

  return {
    ...platformEnv,
    ENV_PATH: emptyDir,
    NODE_ENV: 'test',
    PORT: '3333',
    HOST: '127.0.0.1',
    LOG_LEVEL: 'info',
    APP_KEY: process.env.APP_KEY ?? '0123456789abcdef0123456789abcdef',
    APP_URL: 'http://localhost:3333',
    SESSION_DRIVER: 'memory',
    DB_HOST: '127.0.0.1',
    DB_PORT: '5432',
    DB_USER: 'agento',
    DB_PASSWORD: 'agento',
    DB_DATABASE: 'agento_test',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
    REDIS_DB: '1',
    ...overrides,
  }
}

async function makeProviders() {
  const dir = await makeKeyFileDir()
  const file = join(dir, 'master.key')
  await writeKeyFile(file, randomKeyBase64())
  return {
    dir,
    file: new FileKeyProvider(file),
    env: new EnvKeyProvider(randomKeyBase64()),
  }
}

test.group('Keys', () => {
  test('AC1: wrapKey then unwrapKey returns the original key (file provider)', async ({
    assert,
  }) => {
    const dir = await makeKeyFileDir()
    try {
      const file = join(dir, 'master.key')
      await writeKeyFile(file, randomKeyBase64())
      const provider = new FileKeyProvider(file)

      const key = new Uint8Array(randomBytes(32))
      const wrapped = await provider.wrapKey(key)

      assert.equal(wrapped.provider, 'file')
      assert.lengthOf(wrapped.nonce, 24)
      assert.lengthOf(wrapped.ciphertext, 48)
      assert.deepEqual([...(await provider.unwrapKey(wrapped))], [...key])
    } finally {
      await removeTree(dir)
    }
  })

  test('AC1: wrapKey then unwrapKey returns the original key (env provider)', async ({
    assert,
  }) => {
    const provider = new EnvKeyProvider(randomKeyBase64())
    const key = new Uint8Array(randomBytes(32))
    const wrapped = await provider.wrapKey(key)

    assert.equal(wrapped.provider, 'env')
    assert.lengthOf(wrapped.nonce, 24)
    assert.deepEqual([...(await provider.unwrapKey(wrapped))], [...key])
  })

  test('AC2: unwrapping a tampered ciphertext or nonce fails with KeyUnwrapFailedException', async ({
    assert,
  }) => {
    const { dir, file, env } = await makeProviders()
    try {
      for (const provider of [file, env]) {
        const key = new Uint8Array(randomBytes(32))
        const wrapped = await provider.wrapKey(key)

        const tamperedCiphertext = {
          ...wrapped,
          ciphertext: new Uint8Array(wrapped.ciphertext),
        }
        tamperedCiphertext.ciphertext[0] ^= 0xff
        let error: unknown
        try {
          await provider.unwrapKey(tamperedCiphertext)
        } catch (err) {
          error = err
        }
        assert.instanceOf(error, KeyUnwrapFailedException)
        assert.equal((error as KeyUnwrapFailedException).code, 'KEY_UNWRAP_FAILED')
        assert.notInclude((error as Error).message, Buffer.from(key).toString('base64'))

        const tamperedNonce = { ...wrapped, nonce: new Uint8Array(wrapped.nonce) }
        tamperedNonce.nonce[0] ^= 0xff
        error = undefined
        try {
          await provider.unwrapKey(tamperedNonce)
        } catch (err) {
          error = err
        }
        assert.instanceOf(error, KeyUnwrapFailedException)
        assert.equal((error as KeyUnwrapFailedException).code, 'KEY_UNWRAP_FAILED')
      }

      // The wrong master key fails the same way.
      const wrapped = await env.wrapKey(new Uint8Array(randomBytes(32)))
      const wrong = new EnvKeyProvider(randomKeyBase64())
      let error: unknown
      try {
        await wrong.unwrapKey(wrapped)
      } catch (err) {
        error = err
      }
      assert.instanceOf(error, KeyUnwrapFailedException)
    } finally {
      await removeTree(dir)
    }
  })

  test('AC3: two wraps of the same key give different ciphertexts', async ({ assert }) => {
    const { dir, file, env } = await makeProviders()
    try {
      const key = new Uint8Array(randomBytes(32))
      for (const provider of [file, env]) {
        const first = await provider.wrapKey(key)
        const second = await provider.wrapKey(key)
        assert.notDeepEqual([...first.nonce], [...second.nonce])
        assert.notDeepEqual([...first.ciphertext], [...second.ciphertext])
        assert.deepEqual([...(await provider.unwrapKey(first))], [...key])
        assert.deepEqual([...(await provider.unwrapKey(second))], [...key])
      }
    } finally {
      await removeTree(dir)
    }
  })

  test('AC4: the app refuses to start when the chosen provider setting (file: MASTER_KEY_PATH) is missing', async ({
    assert,
  }) => {
    const emptyDir = await mkdtemp(join(tmpdir(), 'agento-empty-env-'))
    try {
      const { exitCode, output } = await spawnServerBoot(
        childBootEnv(emptyDir, { KEY_PROVIDER: 'file', MASTER_KEY_PATH: '' })
      )
      assert.notEqual(exitCode, 0)
      assert.include(output, 'MASTER_KEY_PATH is not set')
    } finally {
      await rm(emptyDir, { recursive: true, force: true })
    }
  }).timeout(25000)

  test('AC4: the app refuses to start when the chosen provider setting (env: MASTER_KEY) is missing', async ({
    assert,
  }) => {
    const emptyDir = await mkdtemp(join(tmpdir(), 'agento-empty-env-'))
    try {
      const { exitCode, output } = await spawnServerBoot(
        childBootEnv(emptyDir, { KEY_PROVIDER: 'env', MASTER_KEY: '' })
      )
      assert.notEqual(exitCode, 0)
      assert.include(output, 'MASTER_KEY is not set')
    } finally {
      await rm(emptyDir, { recursive: true, force: true })
    }
  }).timeout(25000)

  test('AC4: the app refuses to start when the key is not 32 bytes (env provider with a 16-byte MASTER_KEY)', async ({
    assert,
  }) => {
    const emptyDir = await mkdtemp(join(tmpdir(), 'agento-empty-env-'))
    const shortKey = Buffer.alloc(16, 7).toString('base64')
    try {
      const { exitCode, output } = await spawnServerBoot(
        childBootEnv(emptyDir, { KEY_PROVIDER: 'env', MASTER_KEY: shortKey })
      )
      assert.notEqual(exitCode, 0)
      assert.include(output, 'MASTER_KEY must hold a base64-encoded master key of exactly 32 bytes')
      assert.notInclude(output, shortKey)
    } finally {
      await rm(emptyDir, { recursive: true, force: true })
    }
  }).timeout(25000)

  test('AC5: the file provider refuses a file inside the app folder', async ({ assert }) => {
    const insideDir = await mkdtemp(join(appRoot, '.tmp-keys-inside-'))
    try {
      const file = join(insideDir, 'master.key')
      await writeKeyFile(file, randomKeyBase64())
      assert.throws(() => new FileKeyProvider(file), /MASTER_KEY_PATH is inside the app folder/)
    } finally {
      await removeTree(insideDir)
    }
  })

  test('AC5: the file provider refuses a file with mode wider than 0400', async ({ assert }) => {
    const dir = await makeKeyFileDir()
    try {
      const file = join(dir, 'master.key')
      await writeKeyFile(file, randomKeyBase64())
      await chmod(file, 0o644)
      assert.throws(() => new FileKeyProvider(file), /wider than 0400/)
    } finally {
      await removeTree(dir)
    }
  }).skip(
    process.platform === 'win32',
    'POSIX only: file modes are not enforced on Windows (K007-Q2)'
  )

  test('AC5: the file provider refuses a file owned by another user', async ({ assert }) => {
    const dir = await makeKeyFileDir()
    const realGetuid = process.getuid
    try {
      const file = join(dir, 'master.key')
      await writeKeyFile(file, randomKeyBase64())
      const { uid } = await stat(file)
      // Pretend to run as a different user; chown would need root.
      process.getuid = () => uid + 1
      assert.throws(() => new FileKeyProvider(file), /owned by another user/)
    } finally {
      process.getuid = realGetuid
      await removeTree(dir)
    }
  }).skip(
    process.platform === 'win32',
    'POSIX only: file ownership is not enforced on Windows (K007-Q2)'
  )

  test('AC5: the file provider logs that permissions were not verified on Windows', async ({
    assert,
  }) => {
    const dir = await makeKeyFileDir()
    try {
      const file = join(dir, 'master.key')
      await writeKeyFile(file, randomKeyBase64())
      const warnings: string[] = []
      new FileKeyProvider(file, {
        logger: {
          warn(message: string) {
            warnings.push(message)
          },
        },
      })
      assert.lengthOf(warnings, 1)
      assert.include(warnings[0], 'permissions were not verified')
    } finally {
      await removeTree(dir)
    }
  }).skip(process.platform !== 'win32', 'Windows only: POSIX verifies key file permissions instead')

  test('AC6: master-key:generate writes a 32-byte key with mode 0400, refuses to overwrite and never prints the key', async ({
    assert,
  }) => {
    const dir = await makeKeyFileDir()
    try {
      const file = join(dir, 'master.key')
      const first = await spawnAceGenerate(file)
      assert.equal(first.exitCode, 0)
      assert.include(first.output, 'must be backed up apart from the database')

      const encodedContents = await readFile(file, 'utf8')
      const encoded = encodedContents.trim()
      const decoded = Buffer.from(encoded, 'base64')
      assert.lengthOf(decoded, 32)
      assert.notInclude(first.output, encoded)
      assert.notInclude(first.output, encoded.replace(/=+$/, ''))
      assert.notInclude(first.output, decoded.toString('hex'))

      if (process.platform !== 'win32') {
        const stats = await stat(file)
        assert.equal(stats.mode & 0o777, 0o400)
      }

      const second = await spawnAceGenerate(file)
      assert.notEqual(second.exitCode, 0)
      assert.include(second.output, 'Refusing to overwrite an existing file')
      const encodedAfter = await readFile(file, 'utf8')
      assert.equal(encodedAfter.trim(), encoded)
    } finally {
      await removeTree(dir)
    }
  }).timeout(30000)

  test('AC6: master-key:generate refuses a path inside the app folder', async ({ assert }) => {
    const file = join(appRoot, `.tmp-master-${randomBytes(4).toString('hex')}.key`)
    const { exitCode, output } = await spawnAceGenerate(file)
    assert.notEqual(exitCode, 0)
    assert.include(output, 'inside the app folder')
    assert.isFalse(existsSync(file))
  }).timeout(25000)

  test('AC7: services resolve KeyProvider from the container', async ({ assert }) => {
    const provider = await app.container.make(KeyProvider)
    assert.isTrue(provider instanceof KeyProvider)
    assert.equal(provider.name, keysConfig.provider)
    if (keysConfig.provider === 'env') {
      assert.instanceOf(provider, EnvKeyProvider)
    } else {
      assert.instanceOf(provider, FileKeyProvider)
    }

    const key = new Uint8Array(randomBytes(32))
    assert.deepEqual([...(await provider.unwrapKey(await provider.wrapKey(key)))], [...key])
  })
})
