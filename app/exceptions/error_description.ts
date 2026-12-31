import type { HttpContext } from '@adonisjs/core/http'
import AccountStateException from '#exceptions/account/account_state_exception'

/** How the site answers a known error that no page handles itself. */
export type SiteResponse = 'back' | 'login' | 'verify_notice' | 'not_found'

/**
 * One error in the user's language. The site shows the message (WEB-33)
 * and the app's API sends all of it as JSON (T109 API-03).
 */
export interface ErrorDescription {
  code: string
  message: string
  /** The input the error belongs to. */
  field?: string
  /** A fixed word that tells apart cases sharing one code. */
  reason?: string
}

interface KnownError {
  /** Translation key of the message. */
  key: string | ((error: DomainError) => string)
  site: SiteResponse
  /** False where the site redirects even a request that asks for JSON. */
  siteJson?: false
  field?: string
}

/** The parts of a domain exception (ARC-50) read here. */
export interface DomainError {
  code: string
  status: number
  message: string
  reason?: unknown
  reasons?: unknown
  reasonCode?: unknown
}

const SPACE_REASON_KEYS: Record<string, string> = {
  item_not_found: 'spaces.errors.itemNotFound',
  invalid_item_type: 'spaces.errors.invalidItemType',
  invalid_name: 'spaces.errors.invalidName',
  invalid_description: 'spaces.errors.invalidDescription',
  empty_update: 'spaces.errors.emptyUpdate',
}

const FILE_REASON_KEYS: Record<string, string> = {
  file_required: 'conversations.errors.fileRequired',
  too_large: 'conversations.errors.fileTooLarge',
  type_mismatch: 'conversations.errors.fileTypeMismatch',
}

const VOICE_REASON_KEYS: Record<string, string> = {
  not_set_up: 'conversations.voice.errors.notSetUp',
  already_open: 'conversations.voice.errors.alreadyOpen',
}

/**
 * Every domain exception with a message of its own, by its fixed code
 * (ARC-50). `not_found` ones hide whether the row exists (IAM-12), and
 * MAIL_NOT_CONFIGURED looks like a page that isn't there (EML-09).
 */
const KNOWN_ERRORS: Record<string, KnownError> = {
  REGISTRATION_CLOSED: { key: 'auth.registration.closed', site: 'login', siteJson: false },
  REGISTRATION_WAITLISTED: { key: 'auth.registration.waitlisted', site: 'login', siteJson: false },
  ACCOUNT_SUSPENDED: { key: 'auth.account.suspended', site: 'login', siteJson: false },
  AGE_CONFIRMATION_REQUIRED: { key: 'auth.signup.ageRequired', site: 'back', siteJson: false },
  TERMS_ACCEPTANCE_REQUIRED: { key: 'auth.signup.termsRequired', site: 'back', siteJson: false },
  EMAIL_ALREADY_REGISTERED: {
    key: 'auth.signup.emailAlreadyRegistered',
    site: 'back',
    siteJson: false,
  },
  INVALID_AUTH_TOKEN: {
    key: 'auth.verifyEmail.invalidLink',
    site: 'verify_notice',
    siteJson: false,
  },
  EMAIL_NOT_VERIFIED: { key: 'auth.verifyEmail.required', site: 'verify_notice', siteJson: false },
  REAUTH_REQUIRED: { key: 'auth.reauth.required', site: 'back' },
  INVALID_TWO_FACTOR_CODE: { key: 'auth.twoFactor.invalidCode', site: 'back', siteJson: false },
  SIGN_IN_CODE_EXPIRED: { key: 'auth.authorizeApp.expired', site: 'login' },
  TWO_FACTOR_CHALLENGE_EXPIRED: { key: 'auth.twoFactor.challengeExpired', site: 'login' },
  TWO_FACTOR_MANDATORY: {
    key: (error) =>
      error instanceof AccountStateException
        ? 'settings.security.twoFactorRequired'
        : 'settings.security.twoFactorMandatory',
    site: 'back',
    siteJson: false,
  },
  TWO_FACTOR_NOT_ENABLED: {
    key: 'settings.security.twoFactorNotEnabled',
    site: 'back',
    siteJson: false,
  },
  INVALID_PASSKEY: { key: 'auth.passkey.invalid', site: 'back' },
  ACCOUNT_CLOSED: { key: 'account.closed.heading', site: 'back' },
  ACCOUNT_NOT_CLOSED: { key: 'account.closed.notClosed', site: 'back' },
  ACCOUNT_CLOSURE_EXPIRED: { key: 'account.closed.expired', site: 'back' },
  MAIL_NOT_CONFIGURED: { key: 'errors.pages.not_found.message', site: 'not_found' },

  ASSISTANT_PRESET_NOT_FOUND: { key: 'settings.assistant.errors.presetNotFound', site: 'back' },
  INVALID_ASSISTANT_PRESET: { key: 'settings.assistant.errors.invalidPreset', site: 'back' },
  CUSTOM_DESCRIPTION_NOT_ALLOWED: {
    key: 'settings.assistant.errors.descriptionNotAllowed',
    site: 'back',
  },
  CUSTOM_DESCRIPTION_TOO_LONG: {
    key: 'settings.assistant.errors.descriptionTooLong',
    site: 'back',
  },
  THEME_CHOICE_NOT_ALLOWED: { key: 'settings.appearance.errors.choiceNotAllowed', site: 'back' },
  CUSTOM_ACCENT_CONTRAST: { key: 'admin.appearance.errors.contrastTooLow', site: 'back' },

  AI_EMBEDDING_DIMS_MISMATCH: { key: 'admin.aiProviders.errors.embeddingDims', site: 'back' },
  AI_PROVIDER_NOT_FOUND: { key: 'admin.aiProviders.errors.providerNotFound', site: 'back' },
  AI_MODEL_NOT_FOUND: { key: 'admin.aiProviders.errors.modelNotFound', site: 'back' },
  AI_MODEL_EXISTS: { key: 'admin.aiProviders.errors.modelExists', site: 'back' },
  AI_MODEL_IN_USE: { key: 'admin.aiProviders.errors.modelInUse', site: 'back' },
  AI_FUNCTION_MODEL_REJECTED: {
    key: 'admin.aiProviders.errors.functionModelRejected',
    site: 'back',
  },
  AI_MODEL_FETCH_FAILED: { key: 'admin.aiProviders.errors.fetchFailed', site: 'back' },
  AI_UNAVAILABLE: { key: 'admin.aiProviders.errors.unavailable', site: 'back' },
  AI_REQUEST_REJECTED: { key: 'admin.aiProviders.errors.requestRejected', site: 'back' },

  MEMORY_NOT_FOUND: { key: 'memory.errors.notFound', site: 'not_found' },
  MEMORY_IMPORT_NOT_FOUND: { key: 'memory.import.errors.notFound', site: 'not_found' },
  MEMORY_IMPORT_CLASSIFICATION_FAILED: { key: 'memory.import.errors.classification', site: 'back' },
  MEMORY_IMPORT_TOO_LARGE: { key: 'memory.import.errors.tooLarge', site: 'back' },
  MEMORY_IMPORT_EMPTY_SELECTION: { key: 'memory.import.errors.emptySelection', site: 'back' },

  ERASURE_NOT_FOUND: { key: 'privacy.errors.notFound', site: 'not_found' },
  INVALID_ERASURE_REQUEST: { key: 'privacy.errors.invalidRequest', site: 'back' },
  INVALID_ERASE_CONFIRMATION: { key: 'settings.privacy.erase.invalidWord', site: 'back' },
  DATA_EXPORT_NOT_FOUND: { key: 'settings.privacy.export.errors.notFound', site: 'not_found' },
  DATA_EXPORT_UNAVAILABLE: { key: 'settings.privacy.export.errors.unavailable', site: 'back' },
  INVALID_RETENTION_CHOICE: { key: 'settings.privacy.retention.invalidChoice', site: 'back' },
  INVALID_RETENTION_OPTIONS: { key: 'admin.retentionOptions.errors.invalid', site: 'back' },

  CONVERSATION_NOT_FOUND: { key: 'conversations.errors.notFound', site: 'not_found' },
  INVALID_MESSAGE: { key: 'conversations.errors.invalidMessage', site: 'back' },
  INVALID_CONVERSATION_REQUEST: { key: 'conversations.errors.invalidRequest', site: 'back' },
  INVALID_WEB_CHAT_FILE: {
    key: (error) =>
      FILE_REASON_KEYS[String(error.reason)] ?? 'conversations.errors.fileUnsupported',
    site: 'back',
    field: 'file',
  },

  VOICE_REFUSED: {
    key: (error) =>
      VOICE_REASON_KEYS[String(error.reason)] ?? 'conversations.voice.errors.allowance',
    site: 'back',
  },

  SPACE_NOT_FOUND: { key: 'spaces.errors.notFound', site: 'not_found' },
  SPACE_CAP_EXCEEDED: { key: 'spaces.errors.capExceeded', site: 'back' },
  INVALID_SPACE_REQUEST: {
    key: (error) => SPACE_REASON_KEYS[String(error.reason)] ?? 'spaces.errors.invalidRequest',
    site: 'back',
  },
}

function hasTranslation(ctx: HttpContext, key: string): boolean {
  return ctx.i18n.hasMessage(key) || ctx.i18n.hasFallbackMessage(key)
}

export function translated(ctx: HttpContext, key: string, fallback: string): string {
  return hasTranslation(ctx, key) ? ctx.i18n.t(key) : fallback
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined
  }
  return undefined
}

/** The error's description and how the site answers it; `null` when it is not a known one. */
export function describeKnownError(
  error: unknown,
  ctx: HttpContext
): { description: ErrorDescription; status: number; site: SiteResponse; siteJson: boolean } | null {
  const code = errorCode(error)
  if (!code || !(error instanceof Error) || !Object.hasOwn(KNOWN_ERRORS, code)) {
    return null
  }

  const known = KNOWN_ERRORS[code]
  const domainError = error as unknown as DomainError
  const key = typeof known.key === 'function' ? known.key(domainError) : known.key
  let message = translated(ctx, key, domainError.message)

  // The registration gate may name a message of its own (T800, EXT-04).
  const { reasonCode } = domainError
  if (typeof reasonCode === 'string' && hasTranslation(ctx, reasonCode)) {
    message = ctx.i18n.t(reasonCode)
  }
  if (Array.isArray(domainError.reasons)) {
    const details = domainError.reasons.map((reason) =>
      translated(ctx, `admin.appearance.errors.${reason}`, '')
    )
    message = [message, ...details].filter((text) => text.length > 0).join(' ')
  }

  return {
    description: {
      code,
      message,
      ...(known.field ? { field: known.field } : {}),
      ...(typeof domainError.reason === 'string' ? { reason: domainError.reason } : {}),
    },
    status: domainError.status,
    site: known.site,
    siteJson: known.siteJson !== false,
  }
}
