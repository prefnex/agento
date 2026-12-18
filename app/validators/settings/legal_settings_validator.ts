import vine from '@vinejs/vine'

const optionalUrl = () =>
  vine
    .string()
    .trim()
    .url({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
    .maxLength(2048)
    .nullable()
    .optional()

export const legalSettingsValidator = vine.create({
  minimumAge: vine.number().withoutDecimals().min(1).max(120),
  requireTerms: vine.boolean(),
  termsVersion: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(255)
    .nullable()
    .optional()
    .requiredWhen('requireTerms', '=', true),
  termsUrl: optionalUrl(),
  privacyUrl: optionalUrl(),
  changeSummary: vine
    .object({
      ar: vine.string().trim().minLength(1).maxLength(1000),
      en: vine.string().trim().minLength(1).maxLength(1000),
    })
    .nullable()
    .optional(),
})
