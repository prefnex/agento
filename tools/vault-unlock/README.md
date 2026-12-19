# Agento vault unlock tool

`unlock.mjs` decrypts Agento vault files from an exported key bundle
(ENC-22/ENC-23) with nothing but Node.js and `libsodium-wrappers` — no
Agento code, database, or network. This is the anti-lock-in guarantee:
your files stay readable even if Agento is gone.

## Usage

```sh
# Inspect a bundle (file ids, format version) without decrypting:
node unlock.mjs --bundle-info agento-vault-key.json

# Decrypt one vault file (the bundle must hold exactly one wrapped file
# key, or pass --file-id):
node unlock.mjs agento-vault-key.json <encrypted-file> <out-file>

# Decrypt a specific file from a multi-file bundle:
node unlock.mjs agento-vault-key.json <encrypted-file> <out-file> --file-id <file-id>
```

`libsodium-wrappers` is resolved from the `node_modules` next to this
tool (run `npm install` in the Agento `core/` directory, or in this
folder). The tool exits non-zero with a plain message on any failure
and never prints key material.

Treat the bundle like a password: anyone holding it can decrypt every
vault file it references. Keep it offline, and rotate your vault key in
Agento if it leaks (rotation alone does not protect pre-existing
*copies* of encrypted files — that case needs the full re-encryption
option, ENC-21).

## Bundle format (`agento-vault-key.json`, formatVersion 1)

Produced by Settings → Security → Vault key → “Download my key”
(after re-authentication). JSON object:

| Field | Type | Meaning |
|---|---|---|
| `formatVersion` | number | Bundle format version. Currently `1`. |
| `userKey` | string | The user's raw vault key: 32 bytes, base64. **Secret.** |
| `algorithm` | string | `"XChaCha20-Poly1305 (libsodium)"`. |
| `createdAt` | string | ISO 8601 export timestamp. |
| `wrappedFileKeys` | array | One entry per vault file (see below). |
| `notes` | array | Human-readable notes (informational only). |

Each `wrappedFileKeys` entry:

| Field | Type | Meaning |
|---|---|---|
| `fileId` | string | The vault file's id (UUID). |
| `wrappedKey` | string | File key ciphertext: XChaCha20-Poly1305 encryption of the file's 32-byte key under `userKey`, base64. |
| `nonce` | string | The 24-byte AEAD nonce for that encryption, base64. |

To recover a file key, pass the fields to libsodium's AEAD open in
argument order (additional data and key last):

```js
crypto_aead_xchacha20poly1305_ietf_decrypt(null, wrappedKey, null, nonce, userKey)
```

Export is unavailable while a key rotation is running; finish (or
resume) the rotation first, then export again.

## Vault file format (canonical — K049 must match this)

Encrypted file bytes are a libsodium **secretstream**
(`crypto_secretstream_xchacha20poly1305`) under the file's 32-byte key:

```
[ 24-byte header ][ cipher chunk 0 ][ cipher chunk 1 ] … [ cipher chunk N ]
```

- Header: the 24-byte secretstream header (`..._init_push` output),
  in the clear at offset 0. It contains no key material.
- Plaintext is split into **64 KiB (65536-byte)** chunks before pushing.
- Each pushed chunk grows by the secretstream tag overhead of
  **17 bytes** (`crypto_secretstream_xchacha20poly1305_ABYTES`), so a
  full cipher chunk is 65553 bytes; the last chunk may be shorter.
- Every chunk except the last is pushed with `TAG_MESSAGE`; the last
  chunk (which may be empty, for an empty file) with `TAG_FINAL`.
  Decryption must stop at — and require — the final chunk; any
  truncation, reordering, or modification fails authentication
  (ENC-13).
- Decryption: `..._init_pull(header, fileKey)`, then pull cipher
  chunks of exactly 65553 bytes (the final chunk takes the remainder).

### Wrapped file key column layout

In the database (`vault_files.wrapped_file_key`), the wrapped file key
is stored as a single bytea: **nonce (24 bytes) ‖ ciphertext (48
bytes) = 72 bytes** — the XChaCha20-Poly1305 encryption of the
32-byte file key under the user's key, nonce prefixed. The export
bundle splits these back into the `nonce` / `wrappedKey` fields above.

## ملخص بالعربية

الأداة دي بتفك ملفات الخزنة المشفرة من حزمة المفتاح اللي بتنزّلها من
الإعدادات، من غير ما تحتاج تشغّل Agento أصلًا: المفتاح اللي في الحزمة
بيفك مفتاح الملف، ومفتاح الملف بيفتح الملف المشفّر (secretstream من
libsodium: هيدر 24 بايت وبعديه قطع 64 كيلوبايت). الحزمة نفسها هي
المفتاح الحقيقي لملفاتك — حافظ عليها برّه الجهاز زي الباسورد بالظبط.

```sh
node unlock.mjs --bundle-info agento-vault-key.json
node unlock.mjs agento-vault-key.json <encrypted-file> <out-file>
```
