import vine from '@vinejs/vine'

/**
 * Shared rules for email and password.
 */
const email = () => vine.string().email().maxLength(254)
const password = () => vine.string().minLength(8).maxLength(32)

const timezoneRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value === 'string') {
      try {
        new Intl.DateTimeFormat(undefined, { timeZone: value })
        return value
      } catch {
        // fall through to reporting below
      }
    }
    field.report('The {{ field }} field must be a valid time zone', 'timezone', field)
    return value
  },
  { name: 'timezone' }
)

const timezone = () => vine.string().trim().maxLength(64).use(timezoneRule()).optional()

/**
 * Validator to use when performing self-signup.
 *
 * The "passwordConfirmation" field is declared explicitly, so that it is part
 * of the request body type shared with the frontend. Otherwise the signup form
 * has no way to know about the errors reported for this field.
 *
 * `ageConfirmed` is always required (ACC-06). `termsAccepted` is required only
 * when the instance currently requires terms acceptance, which the controller
 * passes as validation metadata (`meta.requireTerms`, ACC-05).
 */
export const signupValidator = vine.withMetaData<{ requireTerms: boolean }>().create({
  fullName: vine.string().nullable(),
  email: email(),
  password: password(),
  passwordConfirmation: password().sameAs('password'),
  locale: vine.enum(['ar', 'en'] as const).optional(),
  timezone: timezone(),
  ageConfirmed: vine.accepted(),
  /** Optional admission token (EXT-13); carried through, never logged. */
  token: vine.string().trim().maxLength(1024).optional(),
  termsAccepted: vine
    .accepted()
    .optional()
    .requiredWhen((field) => Boolean(field.meta?.requireTerms)),
})

/**
 * Validator to use before validating user credentials
 * during login
 */
export const loginValidator = vine.create({
  email: email(),
  password: vine.string(),
})

/**
 * Validator to use when updating the signed-in user's own profile.
 */
export const updateProfileValidator = vine.create({
  fullName: vine.string().trim().maxLength(255).nullable().optional(),
  locale: vine.enum(['ar', 'en'] as const).optional(),
  timezone: timezone(),
})
