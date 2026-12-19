import vine from '@vinejs/vine'

/** PRV-02 auto-save switch (shared with the memory page, K043). */
export const updateAutoMemoryValidator = vine.create({
  autoMemory: vine.boolean(),
})

/** Typed confirmation word for erase-everything (K047). */
export const eraseEverythingValidator = vine.create({
  confirmationWord: vine.string().trim().minLength(1).maxLength(100),
})

/**
 * PRV-07 retention pick against the instance-configured options
 * list: built per request because the allowed values come from
 * `message_retention_options` (K046-Q1), never from the client.
 */
export function retentionUpdateValidator(options: Array<number | null>) {
  const inOptionsRule = vine.createRule(
    (value, _options, field) => {
      const days = value === null ? null : Number(value)
      if (!options.includes(days)) {
        field.report(
          'The {{ field }} field must be one of the available choices.',
          'retentionOption',
          field
        )
      }
    },
    { name: 'retentionOption' }
  )
  return vine.create({
    retentionDays: vine.number().withoutDecimals().min(1).max(3650).use(inOptionsRule()).nullable(),
  })
}
