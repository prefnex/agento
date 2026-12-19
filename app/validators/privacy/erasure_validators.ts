import vine from '@vinejs/vine'

/** Topic forget (K046): the free-text topic the recall preview resolves. */
export const forgetTopicValidator = vine.create({
  topicText: vine.string().trim().minLength(1).maxLength(500),
})

/** File forget (K046): the vault file id (K049 tables, probe-gated). */
export const forgetFileValidator = vine.create({
  fileId: vine.string().trim().uuid(),
})
