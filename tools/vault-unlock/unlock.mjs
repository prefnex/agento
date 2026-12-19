#!/usr/bin/env node
/**
 * Standalone vault unlock tool (K048, ENC-23).
 *
 * Decrypts one Agento vault file from an export bundle
 * (`agento-vault-key.json`) with no Agento code running: the bundle's
 * user key unwraps the file key, and the file key opens the file's
 * libsodium secretstream. Only `libsodium-wrappers` is required; it is
 * resolved relative to this tool's location (the repo's installed
 * `node_modules`) so the tool works from a plain checkout.
 *
 * Usage:
 *   node unlock.mjs <bundle.json> <encrypted-file> <out-file> [--file-id <id>]
 *   node unlock.mjs --bundle-info <bundle.json>
 *
 * The bundle and vault file formats are specified in README.md next to
 * this file (canonical for K049). Key material is never printed.
 */
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'

const CHUNK_BYTES = 64 * 1024
const HEADER_BYTES = 24
const TAG_BYTES = 17
const CIPHER_CHUNK_BYTES = CHUNK_BYTES + TAG_BYTES

function loadSodium() {
  const require = createRequire(import.meta.url)
  try {
    return require('libsodium-wrappers')
  } catch {
    throw new Error(
      'libsodium-wrappers is not installed. Run `npm install` in the Agento core directory ' +
        '(this tool resolves it from the node_modules folder next to tools/vault-unlock), ' +
        'or install it next to the tool: `npm install libsodium-wrappers` in tools/vault-unlock.'
    )
  }
}

function fail(message) {
  console.error(`unlock: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const args = argv.slice(2)
  let fileId = null
  const positional = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--file-id') {
      fileId = args[++i] ?? null
    } else {
      positional.push(args[i])
    }
  }
  return { positional, fileId, bundleInfo: positional.includes('--bundle-info') }
}

async function readBundle(path) {
  let parsed
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    fail(`could not read bundle JSON at ${path}`)
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.userKey !== 'string') {
    fail('bundle has no userKey')
  }
  if (!Array.isArray(parsed.wrappedFileKeys)) {
    fail('bundle has no wrappedFileKeys list')
  }
  return parsed
}

function printBundleInfo(bundle) {
  console.log(
    JSON.stringify(
      {
        formatVersion: bundle.formatVersion ?? null,
        algorithm: bundle.algorithm ?? null,
        createdAt: bundle.createdAt ?? null,
        wrappedFileKeys: bundle.wrappedFileKeys.map((entry) => entry.fileId),
      },
      null,
      2
    )
  )
}

function pickWrappedKey(bundle, fileId) {
  if (fileId) {
    const entry = bundle.wrappedFileKeys.find((candidate) => candidate.fileId === fileId)
    if (!entry) {
      fail(`bundle has no wrapped file key with id ${fileId}`)
    }
    return entry
  }
  if (bundle.wrappedFileKeys.length === 1) {
    return bundle.wrappedFileKeys[0]
  }
  if (bundle.wrappedFileKeys.length === 0) {
    fail('bundle contains no wrapped file keys')
  }
  fail(
    'bundle contains several wrapped file keys; pass --file-id <id> (see --bundle-info for ids)'
  )
}

async function main() {
  const { positional, fileId, bundleInfo } = parseArgs(process.argv)

  if (bundleInfo) {
    const bundlePath = positional[1]
    if (!bundlePath) {
      fail('usage: node unlock.mjs --bundle-info <bundle.json>')
    }
    printBundleInfo(await readBundle(bundlePath))
    return
  }

  const [bundlePath, encryptedPath, outPath] = positional
  if (!bundlePath || !encryptedPath || !outPath) {
    fail(
      'usage: node unlock.mjs <bundle.json> <encrypted-file> <out-file> [--file-id <id>]\n' +
        '       node unlock.mjs --bundle-info <bundle.json>'
    )
  }

  const bundle = await readBundle(bundlePath)
  const wrapped = pickWrappedKey(bundle, fileId)

  const sodium = loadSodium()
  await sodium.ready

  const userKey = Buffer.from(bundle.userKey, 'base64')
  if (userKey.length !== 32) {
    fail('bundle userKey is not a 32-byte key')
  }

  let fileKey
  try {
    fileKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      Buffer.from(wrapped.wrappedKey, 'base64'),
      null,
      Buffer.from(wrapped.nonce, 'base64'),
      new Uint8Array(userKey)
    )
  } catch {
    fail('could not unwrap the file key with this bundle (wrong key or corrupt bundle)')
  }

  let encrypted
  try {
    encrypted = await readFile(encryptedPath)
  } catch {
    fail(`could not read encrypted file at ${encryptedPath}`)
  }

  let plaintext
  try {
    plaintext = decryptVaultStream(sodium, fileKey, encrypted)
  } catch {
    fail('decryption failed (wrong key or corrupt encrypted file)')
  }

  await writeFile(outPath, plaintext)
  console.log(`unlock: wrote ${plaintext.length} bytes to ${outPath}`)
}

function decryptVaultStream(sodium, fileKey, data) {
  if (data.length < HEADER_BYTES) {
    throw new Error('truncated')
  }
  const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(
    data.subarray(0, HEADER_BYTES),
    fileKey
  )
  const parts = []
  let offset = HEADER_BYTES
  while (offset < data.length) {
    const isLast = offset + CIPHER_CHUNK_BYTES >= data.length
    const piece = data.subarray(offset, Math.min(offset + CIPHER_CHUNK_BYTES, data.length))
    const pulled = sodium.crypto_secretstream_xchacha20poly1305_pull(state, piece, null)
    if (isLast) {
      if (pulled.tag !== sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL) {
        throw new Error('missing final chunk')
      }
    } else if (pulled.tag !== sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE) {
      throw new Error('unexpected final chunk')
    }
    parts.push(Buffer.from(pulled.message))
    offset += piece.length
  }
  if (offset === HEADER_BYTES) {
    throw new Error('no chunks')
  }
  return Buffer.concat(parts)
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : 'unexpected failure')
})
