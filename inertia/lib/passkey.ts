import {
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { urlFor } from '~/client'

export type PasskeyErrorKey = 'cancelled' | 'unsupported' | 'invalid'

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const token = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]*)/)?.[1]
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    throw new Error(`Passkey ceremony request failed (${response.status})`)
  }

  return (await response.json()) as T
}

/**
 * Full passwordless sign-in ceremony (ACC-09): options → assertion → verify.
 * Returns the page the visitor came for, or `null` for the dashboard.
 */
export async function signInWithPasskey(): Promise<string | null> {
  const options = await postJson<PublicKeyCredentialRequestOptionsJSON>(
    urlFor('login.passkey.options')
  )
  const response = await startAuthentication({ optionsJSON: options })
  const { returnTo } = await postJson<{ returnTo: string | null }>(urlFor('login.passkey.verify'), {
    response,
  })
  return returnTo
}

/** Registration ceremony for an authenticated, freshly re-authenticated user. */
export async function registerPasskey(name: string): Promise<void> {
  const options = await postJson<PublicKeyCredentialCreationOptionsJSON>(
    urlFor('settings.security.passkeys.options')
  )
  const response = await startRegistration({ optionsJSON: options })
  await postJson(urlFor('settings.security.passkeys.store'), { name, response })
}

/** Passkey re-authentication ceremony (opens the IAM-14 window). */
export async function reauthWithPasskey(): Promise<void> {
  const options = await postJson<PublicKeyCredentialRequestOptionsJSON>(
    urlFor('settings.reauth.passkey.options')
  )
  const response = await startAuthentication({ optionsJSON: options })
  await postJson(urlFor('settings.reauth.passkey.verify'), { response })
}

export function isPasskeySupported(): boolean {
  return typeof window !== 'undefined' && 'PublicKeyCredential' in window
}

/**
 * Maps a ceremony failure to a translated message key: user dismissal
 * (NotAllowedError from the browser) is a cancellation, missing platform
 * support is unsupported, everything else is an invalid response.
 */
export function passkeyErrorKey(error: unknown): PasskeyErrorKey {
  if (!isPasskeySupported()) {
    return 'unsupported'
  }

  if (error instanceof WebAuthnError) {
    const causeName = error.cause instanceof Error ? error.cause.name : undefined
    if (causeName === 'NotAllowedError' || error.code === 'ERROR_CEREMONY_ABORTED') {
      return 'cancelled'
    }
    if (
      causeName === 'NotSupportedError' ||
      error.code === 'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT'
    ) {
      return 'unsupported'
    }
  }

  return 'invalid'
}
