import vine from '@vinejs/vine'
import { WELCOME_CHOICES } from '#services/personalization/welcome'
import { avatarPresetField } from '#validators/personalization/avatar_validator'

const emptyPresetIdRule = vine.createRule((value) => value, { name: 'emptyPresetId' })

/**
 * A choice in a form, such as a preset: an empty submission (the "none" choice) clears
 * the reference, a missing field keeps the current value on a patch.
 */
const presetIdField = () =>
  vine
    .string()
    .trim()
    .maxLength(64)
    .use(emptyPresetIdRule())
    .nullable()
    .optional()
    .transform((value) => (value ? value : value === '' || value === null ? null : undefined))

export const presetValidator = vine.create({
  kind: vine.enum(['personality', 'style'] as const),
  label: vine.object({
    ar: vine.string().trim().minLength(1).maxLength(64),
    en: vine.string().trim().minLength(1).maxLength(64),
  }),
  instructions: vine.string().trim().minLength(1).maxLength(2000),
  enabled: vine.boolean(),
  sortOrder: vine.number().withoutDecimals().min(0).max(10000).optional(),
})

export const updatePresetValidator = vine.create({
  kind: vine.enum(['personality', 'style'] as const).optional(),
  label: vine
    .object({
      ar: vine.string().trim().minLength(1).maxLength(64),
      en: vine.string().trim().minLength(1).maxLength(64),
    })
    .optional(),
  instructions: vine.string().trim().minLength(1).maxLength(2000).optional(),
  enabled: vine.boolean().optional(),
  sortOrder: vine.number().withoutDecimals().min(0).max(10000).optional(),
})

/** Flat admin form shape: the controller maps it to the nested domain shape. */
export const presetFormValidator = vine.create({
  kind: vine.enum(['personality', 'style'] as const),
  labelAr: vine.string().trim().minLength(1).maxLength(64),
  labelEn: vine.string().trim().minLength(1).maxLength(64),
  instructions: vine.string().trim().minLength(1).maxLength(2000),
  enabled: vine.boolean(),
  sortOrder: vine.number().withoutDecimals().min(0).max(10000).optional(),
})

export const assistantDefaultsValidator = vine.create({
  defaultName: vine.string().trim().minLength(1).maxLength(64),
  defaultPersonalityPresetId: presetIdField(),
  defaultStylePresetId: presetIdField(),
  defaultAvatarPreset: avatarPresetField(),
  allowCustomDescription: vine.boolean(),
  maxCustomDescriptionLength: vine.number().withoutDecimals().min(1).max(10000),
})

export const updateAssistantProfileValidator = vine.create({
  assistantName: vine.string().trim().minLength(1).maxLength(64).optional(),
  avatarPreset: avatarPresetField(),
  personalityPresetId: presetIdField(),
  stylePresetId: presetIdField(),
  customDescription: vine.string().trim().maxLength(10000).nullable().optional(),
  // Not checked against a list: a voice the model lacks is never sent to it (T308 LVC-12).
  voice: presetIdField(),
})

/** Both documents travel with every reply, so they stay short enough to be cheap. */
export const MAX_ASSISTANT_DOCUMENT_LENGTH = 8000

export const saveAssistantDocumentValidator = vine.create({
  content: vine.string().trim().minLength(1).maxLength(MAX_ASSISTANT_DOCUMENT_LENGTH),
})

/** The first documents, as the user saves them from the welcome (ACC-47). */
export const saveWelcomeDraftValidator = vine.create({
  soul: vine.string().trim().minLength(1).maxLength(MAX_ASSISTANT_DOCUMENT_LENGTH),
  style: vine.string().trim().minLength(1).maxLength(MAX_ASSISTANT_DOCUMENT_LENGTH),
})

export const welcomeChoiceValidator = vine.create({
  choice: vine.enum(WELCOME_CHOICES),
})

export const assistantDocumentParamsValidator = vine.create({
  params: vine.object({
    kind: vine.enum(['soul', 'style'] as const),
  }),
})

/** The files of the editor: MEMORY is the user's memories, not a document of its own (MEM-10). */
export const assistantFileParamsValidator = vine.create({
  params: vine.object({
    file: vine.enum(['soul', 'style', 'memory'] as const),
  }),
})
