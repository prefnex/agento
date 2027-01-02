import vine from '@vinejs/vine'

/** About 650 KB of JPEG; the body limit is 1 MB. */
const MAX_IMAGE_BASE64 = 900_000

/** The app cuts its texts at 30,000 characters (T307 CW-10). */
const MAX_TEXT = 40_000

export const deviceCommandResultValidator = vine.create({
  status: vine.enum(['done', 'refused', 'failed'] as const),
  reason: vine
    .string()
    .regex(/^[a-z_]{1,60}$/)
    .optional(),
  window: vine.string().maxLength(200).optional(),
  windows: vine.array(vine.string().maxLength(200)).maxLength(20).optional(),
  text: vine.string().maxLength(MAX_TEXT).optional(),
  folder: vine.string().maxLength(1000).optional(),
  sandboxed: vine.boolean().optional(),
  screens: vine.number().min(1).max(16).withoutDecimals().optional(),
  image: vine
    .object({
      screen: vine.number().min(1).max(16).withoutDecimals(),
      width: vine.number().min(1).max(4096).withoutDecimals(),
      height: vine.number().min(1).max(4096).withoutDecimals(),
      mimeType: vine.enum(['image/jpeg'] as const),
      // JPEG bytes start with FF D8 FF, which is `/9j/` in base64.
      data: vine
        .string()
        .maxLength(MAX_IMAGE_BASE64)
        .regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/),
    })
    .optional(),
})
