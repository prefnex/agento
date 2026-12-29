import vine from '@vinejs/vine'

/** The app starts every kind of forgetting in one place (K100). */
export const createErasureValidator = vine.create({
  scope: vine.enum(['item', 'topic', 'conversation', 'file', 'everything'] as const),
  memoryId: vine.string().uuid().optional().requiredWhen('scope', '=', 'item'),
  topicText: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(500)
    .optional()
    .requiredWhen('scope', '=', 'topic'),
  conversationId: vine.string().uuid().optional().requiredWhen('scope', '=', 'conversation'),
  fileId: vine.string().uuid().optional().requiredWhen('scope', '=', 'file'),
  confirmationWord: vine
    .string()
    .trim()
    .maxLength(100)
    .optional()
    .requiredWhen('scope', '=', 'everything'),
})

/** Topic forget (K046): the free-text topic the recall preview resolves. */
export const forgetTopicValidator = vine.create({
  topicText: vine.string().trim().minLength(1).maxLength(500),
})

/** File forget (K046): the vault file id (K049 tables, probe-gated). */
export const forgetFileValidator = vine.create({
  fileId: vine.string().trim().uuid(),
})
