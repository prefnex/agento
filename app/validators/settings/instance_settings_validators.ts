import vine from '@vinejs/vine'
import { MAIL_TRANSPORTS } from '#validators/settings/mail_settings_validator'

export const generalSettingsValidator = vine.create({
  productName: vine.string().trim().minLength(1).maxLength(64),
})

export const registrationSettingsValidator = vine.create({
  open: vine.boolean(),
})

export const securitySettingsValidator = vine.create({
  requireTwoFactorForAll: vine.boolean(),
  requireTwoFactorForAdmins: vine.boolean().optional(),
})

/**
 * K047 retention-options editor: the stored shape validated by
 * `RetentionOptionsSettingsService.save` (≤6 entries, 1..3650 days
 * or null for forever). Duplicates and the default-in-list rule are
 * domain checks in the service.
 */
export const retentionOptionsValidator = vine.create({
  options: vine
    .array(vine.unionOfTypes([vine.number().withoutDecimals().min(1).max(3650), vine.null()]))
    .minLength(1)
    .maxLength(6),
  defaultDays: vine.number().withoutDecimals().min(1).max(3650).nullable(),
})

/**
 * Request shape for the retention-options editor form: the admin
 * types the day values comma-separated (`30, 90, 365, forever`);
 * the controller parses tokens and the service re-validates the
 * stored shape strictly.
 */
export const retentionOptionsFormValidator = vine.create({
  optionsText: vine.string().trim().minLength(1).maxLength(200),
  defaultDays: vine.number().withoutDecimals().min(1).max(3650).nullable().optional(),
})

/** K047-R2: the data-export availability toggle (admin). */
export const dataExportAvailabilityValidator = vine.create({
  enabled: vine.boolean(),
})

export const lifecycleSettingsValidator = vine.create({
  closureGraceDays: vine.number().withoutDecimals().min(1).max(365),
})

/**
 * Per-task caps (K052-R4, TSK-15/TSK-09): bounds mirror the read-side
 * fallbacks in TaskPlanningService.resolveTaskCaps — values outside
 * these ranges are refused here rather than silently defaulted.
 */
const emptyOrCostRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value !== 'string' || value.trim() === '') {
      return
    }
    const cost = Number(value.trim())
    if (!Number.isFinite(cost) || cost < 0) {
      field.report('The cost cap must be zero or more', 'emptyOrCost', field)
    }
  },
  { name: 'emptyOrCost' }
)

const emptyOrConcurrencyRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value !== 'string' || value.trim() === '') {
      return
    }
    const limit = Number(value.trim())
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      field.report('The concurrency default must be between 1 and 50', 'emptyOrConcurrency', field)
    }
  },
  { name: 'emptyOrConcurrency' }
)

export const taskCapsValidator = vine.create({
  taskMaxSteps: vine.number().withoutDecimals().min(1).max(1000),
  taskMaxSeconds: vine.number().withoutDecimals().min(60).max(604800),
  taskStepMaxAttempts: vine.number().withoutDecimals().min(1).max(20),
  // K053-R12: optional caps arrive as form strings (empty = unset),
  // transformed to a number or null for `saveCaps`.
  taskMaxCostUsd: vine
    .string()
    .trim()
    .maxLength(32)
    .use(emptyOrCostRule())
    .optional()
    .transform((value) => (value ? Number(value) : null)),
  taskConcurrencyDefault: vine
    .string()
    .trim()
    .maxLength(8)
    .use(emptyOrConcurrencyRule())
    .optional()
    .transform((value) => (value ? Number(value) : null)),
})

export const testMailValidator = vine.create({
  toAddress: vine.string().trim().email().maxLength(254),
})

/**
 * Form rules shared by the admin screens: HTML forms submit every field,
 * so optional inputs arrive as empty strings. Empty values are allowed
 * here and normalized away by `.transform()` so the domain validators in
 * the services still see clean `null` / `undefined` values.
 */
const emptyOrUrlRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value !== 'string' || value.trim() === '') {
      return
    }
    try {
      const url = new URL(value.trim())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('Unsupported protocol')
      }
    } catch {
      field.report('The {{ field }} field must be a valid URL', 'url', field)
    }
  },
  { name: 'emptyOrUrl' }
)

const emptyOrPortRule = vine.createRule(
  (value, _options, field) => {
    if (typeof value !== 'string' || value.trim() === '') {
      return
    }
    const port = Number(value.trim())
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      field.report('The port field must be between 1 and 65535', 'emptyOrPort', field)
    }
  },
  { name: 'emptyOrPort' }
)

const optionalUrlField = () =>
  vine
    .string()
    .trim()
    .maxLength(2048)
    .use(emptyOrUrlRule())
    .nullable()
    .optional()
    .transform((value) => value || null)

const optionalTextField = (maxLength: number) =>
  vine
    .string()
    .trim()
    .maxLength(maxLength)
    .optional()
    .transform((value) => (value ? value : undefined))

/**
 * Request shape for the legal settings form (flat change-summary fields).
 * The controller maps it to the nested domain shape validated again by
 * `LegalSettingsService` with `legalSettingsValidator`.
 */
export const legalSettingsFormValidator = vine.create({
  minimumAge: vine.number().withoutDecimals().min(1).max(120),
  requireTerms: vine.boolean(),
  termsVersion: vine
    .string()
    .trim()
    .maxLength(255)
    .nullable()
    .optional()
    .transform((value) => value || null),
  termsUrl: optionalUrlField(),
  privacyUrl: optionalUrlField(),
  changeSummaryAr: optionalTextField(1000),
  changeSummaryEn: optionalTextField(1000),
})

/**
 * Request shape for the mail settings form. The controller passes the
 * validated payload to `MailSettingsService.save`, which re-validates it
 * with `mailSettingsValidator` (including the SMTP host requirement).
 */
export const mailSettingsFormValidator = vine.create({
  transport: vine.enum(MAIL_TRANSPORTS),
  fromName: vine.string().trim().minLength(1).maxLength(120),
  fromAddress: vine.string().trim().email().maxLength(254),
  host: optionalTextField(255),
  port: vine
    .string()
    .trim()
    .maxLength(5)
    .use(emptyOrPortRule())
    .optional()
    .transform((value) => (value ? Number(value) : undefined)),
  secure: vine.boolean().optional(),
  user: optionalTextField(255),
  baseUrl: vine
    .string()
    .trim()
    .maxLength(2048)
    .use(emptyOrUrlRule())
    .optional()
    .transform((value) => (value ? value : undefined)),
  secret: vine
    .string()
    .maxLength(2048)
    .optional()
    .transform((value) => (value ? value : undefined)),
})
