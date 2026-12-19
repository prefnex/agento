/**
 * Credential-shaped text patterns (SCR-05, SCR-06) shared by every
 * place a secret might leak in text form: the chat detector
 * (`SecretTextDetector`), the app logger scrubber, and the K039 run
 * loop's step redactor (`scrubCredentialText`, moved here verbatim —
 * same patterns, same replacements).
 *
 * The scrub is deliberately pattern-based and conservative: it catches
 * credential-SHAPED values (known key prefixes, bearer tokens,
 * credential assignments) and knowingly does NOT try to judge arbitrary
 * high-entropy strings with no credential shape — those cannot be
 * told apart from ids, hashes and long URLs, and tools must never
 * return user secrets in the first place (SCR-02/03). This is the
 * safety net, not the wall.
 */
export const SECRET_REDACTED = '[redacted]'

/**
 * Credential-shaped VALUES inside free text (K039-R5), whatever key
 * they sit under: bearer tokens, `sk-…` provider keys, and
 * `key=value`/`key: value` assignments of credential-shaped names.
 * Order matters: bearer first, so `Authorization: Bearer <token>`
 * cannot leak the token past the assignment pattern.
 */
const BEARER_VALUE_PATTERN = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi
const SK_VALUE_PATTERN = /\bsk-[A-Za-z0-9_-]{4,}\b/g
const KV_VALUE_PATTERN =
  /\b(api[_-]?key|secret|token|password|passwd|authorization|credentials?)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi

export function scrubCredentialText(text: string): string {
  return text
    .replace(BEARER_VALUE_PATTERN, 'Bearer [redacted]')
    .replace(SK_VALUE_PATTERN, '[redacted]')
    .replace(KV_VALUE_PATTERN, '$1$2[redacted]')
}

/**
 * Additional known-shape credential patterns for the broader scrub
 * (chat detection, logs): JWTs, GitHub/Slack/Google/AWS token shapes,
 * and wider credential assignments whose value is at least 8 chars
 * (the length floor is the false-positive guard for prose that merely
 * mentions a credential word).
 */
const JWT_VALUE_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g
const GITHUB_TOKEN_PATTERN = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g
const GITHUB_PAT_PATTERN = /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g
const AWS_ACCESS_KEY_PATTERN = /\bAKIA[0-9A-Z]{16}\b/g
const SLACK_TOKEN_PATTERN = /\bxox[baprs]-[A-Za-z0-9-]{10,}/g
const GOOGLE_API_KEY_PATTERN = /\bAIza[A-Za-z0-9_-]{20,}\b/g
const EXTENDED_KV_VALUE_PATTERN =
  /\b(access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key|passphrase|pwd)\b(\s*[:=]\s*)("[^"]{8,}"|'[^']{8,}'|[^\s,;]{8,})/gi

/**
 * The broad scrub: K039's credential patterns plus the wider
 * known-shape patterns above. Used where a secret-shaped string must
 * never persist at all (chat content) or never reach a log line.
 */
export function scrubSecretText(text: string): string {
  return scrubCredentialText(text)
    .replace(JWT_VALUE_PATTERN, SECRET_REDACTED)
    .replace(GITHUB_TOKEN_PATTERN, SECRET_REDACTED)
    .replace(GITHUB_PAT_PATTERN, SECRET_REDACTED)
    .replace(AWS_ACCESS_KEY_PATTERN, SECRET_REDACTED)
    .replace(SLACK_TOKEN_PATTERN, SECRET_REDACTED)
    .replace(GOOGLE_API_KEY_PATTERN, SECRET_REDACTED)
    .replace(EXTENDED_KV_VALUE_PATTERN, '$1$2[redacted]')
}

/**
 * Object keys whose whole value is credential material (K039-R5,
 * extended K041-R3 with the crypto-storage column names and cookie
 * headers so a logged row/header can never carry them either).
 */
export const SECRET_KEY_PATTERN =
  /secret|token|password|passwd|api[_-]?key|authorization|credential|private[_-]?key|passphrase|ciphertext|nonce|wrapped[_-]?key|cookie/i

const MAX_SCRUB_DEPTH = 10
const DEPTH_REDACTED = '[redacted-depth]'
const BYTES_REDACTED = '[redacted-bytes]'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isByteArray(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array
}

/** Whole-value replacement for one key: bytes get their own marker (K041-R3). */
function redactedForKey(value: unknown): string {
  return isByteArray(value) ? BYTES_REDACTED : SECRET_REDACTED
}

/**
 * Scrubs one record's own enumerable string-keyed properties into a
 * plain copy (K041-R3): credential-shaped keys lose their whole value
 * (byte arrays get `[redacted-bytes]`), function values are skipped,
 * everything else recurses. Used for plain records and for non-plain
 * class instances alike — an instance's own props may carry exactly
 * the fields a log line must not (K039-R5 walker precedent, widened).
 */
function scrubRecordEntries(
  record: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'function') {
      continue
    }
    // `secretId` is the opaque row reference logged for traceability
    // (K041-Q4) — like providerId/userId it passes through (its string
    // value still gets the pattern scrub); every other credential-
    // shaped key loses its whole value.
    const losesValue = key !== 'secretId' && SECRET_KEY_PATTERN.test(key)
    out[key] = losesValue ? redactedForKey(entry) : scrubSecretsInValue(entry, depth + 1)
  }
  return out
}

/**
 * Deep-copies a log-bound value with credentials scrubbed (SCR-05):
 * credential-shaped KEYS lose their whole value, string values get the
 * broad text scrub at any key, arrays walk element-wise, and
 * non-plain objects are rebuilt as plain copies of their scrubbed own
 * enumerable props (functions skipped). Exceptions that pass through
 * untouched: byte arrays under non-credential keys and objects with
 * their own `toJSON` (Date, Lucid models) — pino serializes those
 * itself, and their serializers are part of their module's contract.
 * `Error` is rebuilt with scrubbed message/stack plus its custom
 * enumerable props and `cause` scrubbed (K041-R3).
 *
 * Depth-capped (K041-R3): past the cap the value is replaced with
 * `[redacted-depth]` rather than passed through unscrubbed, so a
 * pathological payload can neither blow up logging nor smuggle a
 * secret below the walk.
 */
export function scrubSecretsInValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return scrubSecretText(value)
  }
  if (value instanceof Error) {
    const message = scrubSecretText(value.message)
    const scrubbed = new Error(message)
    scrubbed.name = value.name
    if (value.stack) {
      scrubbed.stack = scrubSecretText(value.stack)
    }
    // An Error's own enumerable props are its custom fields; read them
    // through a record view (message/stack/cause are non-enumerable).
    const errorProps: Record<string, unknown> = value as unknown as Record<string, unknown>
    const custom = scrubRecordEntries(errorProps, depth)
    for (const [key, entry] of Object.entries(custom)) {
      ;(scrubbed as unknown as Record<string, unknown>)[key] = entry
    }
    if ('cause' in value) {
      ;(scrubbed as unknown as Record<string, unknown>).cause = scrubSecretsInValue(
        value.cause,
        depth + 1
      )
    }
    return scrubbed
  }
  if (isByteArray(value)) {
    return value
  }
  if (depth >= MAX_SCRUB_DEPTH) {
    return DEPTH_REDACTED
  }
  if (Array.isArray(value)) {
    return value.map((entry) => scrubSecretsInValue(entry, depth + 1))
  }
  if (isPlainRecord(value)) {
    return scrubRecordEntries(value, depth)
  }
  if (typeof value === 'object' && value !== null) {
    if ('toJSON' in value && typeof value.toJSON === 'function') {
      return value
    }
    return scrubRecordEntries(value as Record<string, unknown>, depth)
  }
  return value
}
