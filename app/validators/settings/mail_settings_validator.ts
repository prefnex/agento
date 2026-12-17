import vine from '@vinejs/vine'

export const MAIL_TRANSPORTS = ['smtp', 'resend', 'brevo'] as const
export type MailTransportKind = (typeof MAIL_TRANSPORTS)[number]

export const mailSettingsValidator = vine.create({
  transport: vine.enum(MAIL_TRANSPORTS),
  fromName: vine.string().trim().minLength(1).maxLength(120),
  fromAddress: vine.string().trim().email().maxLength(254),
  host: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(255)
    .optional()
    .requiredWhen('transport', '=', 'smtp'),
  port: vine.number().min(1).max(65535).optional(),
  secure: vine.boolean().optional(),
  user: vine.string().trim().maxLength(255).optional(),
  baseUrl: vine.string().trim().url({ require_tld: false }).optional(),
  secret: vine.string().minLength(1).maxLength(2048).optional(),
})
