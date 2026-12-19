import { scrubSecretText } from '#services/secrets/secret_patterns'

export interface SecretTextRedaction {
  redactedText: string
  /** True when the text carried a credential-shaped value. */
  detected: boolean
}

/**
 * Chat secret detection (SCR-06, SEC-03): user-supplied text that
 * looks like a credential is never persisted verbatim — the caller
 * stores `redactedText` instead and tells the user to delete the
 * message and use the secure settings page. Pattern-based and
 * conservative (see `secret_patterns.ts` for the shapes and the
 * false-positive guards); normal prose, URLs and long non-credential
 * text pass through untouched.
 */
export default class SecretTextDetector {
  redact(text: string): SecretTextRedaction {
    const redactedText = scrubSecretText(text)
    return { redactedText, detected: redactedText !== text }
  }
}
