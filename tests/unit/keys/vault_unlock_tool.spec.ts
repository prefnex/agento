import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import sodium from 'libsodium-wrappers'

const execFileAsync = promisify(execFile)

const TOOL_PATH = fileURLToPath(new URL('../../../tools/vault-unlock/unlock.mjs', import.meta.url))
const FILE_ID = '11111111-2222-4333-8444-555555555555'

interface Fixture {
  dir: string
  bundlePath: string
  encryptedPath: string
  plaintextPath: string
  userKey: Uint8Array
}

/**
 * Independent fixture generation (ENC-23): libsodium directly, no
 * Agento crypto helpers — the bundle wraps the file key under the
 * user key, and the plaintext (200_000 bytes, several chunks) is
 * secretstream-encrypted per the canonical format in
 * `tools/vault-unlock/README.md`.
 */
async function makeFixture(): Promise<Fixture> {
  await sodium.ready
  const dir = await mkdtemp(join(tmpdir(), 'vault-unlock-'))
  const userKey = sodium.randombytes_buf(32)
  const fileKey = sodium.randombytes_buf(32)
  const nonce = sodium.randombytes_buf(24)
  const wrappedKey = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    fileKey,
    null,
    null,
    nonce,
    userKey
  )

  const bundle = {
    formatVersion: 1,
    userKey: Buffer.from(userKey).toString('base64'),
    algorithm: 'XChaCha20-Poly1305 (libsodium)',
    wrappedFileKeys: [
      {
        fileId: FILE_ID,
        wrappedKey: Buffer.from(wrappedKey).toString('base64'),
        nonce: Buffer.from(nonce).toString('base64'),
      },
    ],
  }
  const bundlePath = join(dir, 'bundle.json')
  await writeFile(bundlePath, JSON.stringify(bundle))

  const plaintext = Buffer.alloc(200_000)
  for (let i = 0; i < plaintext.length; i++) {
    plaintext[i] = i % 251
  }
  const plaintextPath = join(dir, 'plain.bin')
  await writeFile(plaintextPath, plaintext)

  const push = sodium.crypto_secretstream_xchacha20poly1305_init_push(fileKey)
  const parts: Buffer[] = [Buffer.from(push.header)]
  let offset = 0
  while (offset < plaintext.length) {
    const piece = plaintext.subarray(offset, offset + 64 * 1024)
    const isLast = offset + piece.length >= plaintext.length
    parts.push(
      Buffer.from(
        sodium.crypto_secretstream_xchacha20poly1305_push(
          push.state,
          piece,
          null,
          isLast
            ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
            : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE
        )
      )
    )
    offset += piece.length
  }
  const encryptedPath = join(dir, 'vault-file.enc')
  await writeFile(encryptedPath, Buffer.concat(parts))

  return { dir, bundlePath, encryptedPath, plaintextPath, userKey }
}

async function runTool(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, [TOOL_PATH, ...args])
}

test.group('vault-unlock tool (K048, ENC-23)', () => {
  test('AC5: decrypts a fixture vault file from a fixture bundle, byte-identical', async ({
    assert,
  }) => {
    const fixture = await makeFixture()
    try {
      const outPath = join(fixture.dir, 'out.bin')
      const { stdout } = await runTool([
        fixture.bundlePath,
        fixture.encryptedPath,
        outPath,
        '--file-id',
        FILE_ID,
      ])
      assert.include(stdout, '200000 bytes')

      const decrypted = await readFile(outPath)
      const plaintext = await readFile(fixture.plaintextPath)
      assert.equal(decrypted.toString('hex'), plaintext.toString('hex'))

      // Key material never reaches stdout.
      assert.notInclude(stdout, Buffer.from(fixture.userKey).toString('base64'))
    } finally {
      await rm(fixture.dir, { recursive: true, force: true })
    }
  })

  test('--bundle-info lists wrapped file ids without printing the key', async ({ assert }) => {
    const fixture = await makeFixture()
    try {
      const { stdout } = await runTool(['--bundle-info', fixture.bundlePath])
      const info = JSON.parse(stdout) as { formatVersion: number; wrappedFileKeys: string[] }
      assert.equal(info.formatVersion, 1)
      assert.deepEqual(info.wrappedFileKeys, [FILE_ID])
      assert.notInclude(stdout, Buffer.from(fixture.userKey).toString('base64'))
    } finally {
      await rm(fixture.dir, { recursive: true, force: true })
    }
  })

  test('a bundle with the wrong user key fails and writes nothing', async ({ assert }) => {
    const fixture = await makeFixture()
    try {
      await sodium.ready
      const wrong = {
        formatVersion: 1,
        userKey: Buffer.from(sodium.randombytes_buf(32)).toString('base64'),
        algorithm: 'XChaCha20-Poly1305 (libsodium)',
        wrappedFileKeys: [
          {
            fileId: FILE_ID,
            wrappedKey: '',
            nonce: '',
          },
        ],
      }
      // Rebuild the wrapped entry from the good bundle so only the key is wrong.
      const good = JSON.parse(await readFile(fixture.bundlePath, 'utf8')) as typeof wrong
      wrong.wrappedFileKeys = good.wrappedFileKeys
      const wrongPath = join(fixture.dir, 'wrong-bundle.json')
      await writeFile(wrongPath, JSON.stringify(wrong))

      const outPath = join(fixture.dir, 'should-not-exist.bin')
      await assert.rejects(() => runTool([wrongPath, fixture.encryptedPath, outPath]))
      await assert.rejects(() => readFile(outPath))
    } finally {
      await rm(fixture.dir, { recursive: true, force: true })
    }
  })
})
