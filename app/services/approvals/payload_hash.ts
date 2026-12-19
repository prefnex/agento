import { createHash } from 'node:crypto'

/**
 * Canonical payload hashing for approvals (APR-15, AG-14).
 *
 * Rule (K040): the hash covers the ENTIRE payload object exactly as
 * presented to the owner — no field subset, no volatile-field
 * exclusions. The canonicalizer is recursive key-sort with
 * `undefined`-drop, so two payloads hash equal iff their JSON values
 * are structurally equal regardless of key order; ANY field change
 * after display (content, recipient, amount, time, …) re-hashes and
 * therefore requires a fresh approval. Simpler and safer than a
 * per-action subset: there is no list of "display-critical" fields to
 * drift out of sync with what a tool actually sends.
 *
 * The payload is the tool's validated argument object (already
 * JSON-shaped), so numbers/strings/booleans/null/arrays/records are
 * the only values expected; anything else stringifies defensively.
 */
export function canonicalizePayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalizePayload(entry))
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) {
        out[key] = canonicalizePayload(entry)
      }
    }
    return out
  }
  return value
}

/** SHA-256 over the canonical JSON form, as raw bytes for `bytea`. */
export function canonicalPayloadHash(payload: unknown): Buffer {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizePayload(payload)))
    .digest()
}

/**
 * Normalizes a stored `bytea` hash (pg returns Buffer; some drivers
 * surface hex/latin1 strings) to bytes for a constant-shape compare.
 */
function hashBytes(stored: Buffer | string): Buffer {
  if (Buffer.isBuffer(stored)) {
    return stored
  }
  const text = String(stored)
  return Buffer.from(text.startsWith('\\x') ? text.slice(2) : text, 'hex')
}

/** True when `payload` still hashes to the approved version (APR-15). */
export function payloadMatchesHash(payload: unknown, storedHash: Buffer | string): boolean {
  const expected = hashBytes(storedHash)
  const actual = canonicalPayloadHash(payload)
  return expected.length === actual.length && expected.equals(actual)
}
