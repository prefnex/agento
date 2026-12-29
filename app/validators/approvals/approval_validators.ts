import vine from '@vinejs/vine'

/**
 * approve / reject / edit (APR-14). An edit carries the whole new
 * payload, or only the texts that changed on the card (`edits`).
 */
export const decideApprovalValidator = vine.create({
  decision: vine.enum(['approve', 'reject', 'edit'] as const),
  edits: vine.record(vine.string().maxLength(65_000)).optional(),
  editedPayload: vine
    .record(vine.any())
    .optional()
    .requiredWhen((field) => field.parent.decision === 'edit' && !field.parent.edits),
})

const optionalTextField = (maxLength: number) =>
  vine
    .string()
    .trim()
    .maxLength(maxLength)
    .nullable()
    .optional()
    .transform((value) => (value ? value : undefined))

/**
 * Standing-approval create form (APR-20..23): the service re-validates
 * the hard limits (payment cap, counterparty, ≤30d expiry,
 * non-preapprovable types); the form only bounds field shapes.
 */
export const createStandingApprovalValidator = vine.create({
  actionType: vine.string().trim().minLength(1).maxLength(100),
  // K040-R7: a named counterparty is always required.
  counterparty: vine.string().trim().minLength(1).maxLength(255),
  amountCapMinor: vine.number().withoutDecimals().min(0).optional(),
  currency: optionalTextField(3),
  expiresInDays: vine.number().withoutDecimals().min(1).max(30).optional(),
})
