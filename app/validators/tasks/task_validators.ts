import vine from '@vinejs/vine'

/** Dashboard goal creation (K052, TSK-14): the category picker comes first. */
export const createGoalValidator = vine.create({
  categoryId: vine.string().trim().uuid(),
  title: vine.string().trim().minLength(1).maxLength(500),
  reportEvery: vine.string().trim().minLength(1).maxLength(60).optional(),
})

/** Dashboard goal edit: progress report and/or status change. */
export const updateGoalValidator = vine.create({
  percent: vine.number().withoutDecimals().min(0).max(100).optional(),
  status: vine.enum(['active', 'done', 'archived'] as const).optional(),
})

/** Dashboard approval re-request (K053/TSK-11): the step to ask again for. */
export const reRequestApprovalValidator = vine.create({
  stepId: vine.string().trim().uuid(),
})

/** Admin category edit (K052 step 5): labels ar/en, icon, order, enabled. */
export const updateGoalCategoryValidator = vine.create({
  labelAr: vine.string().trim().minLength(1).maxLength(120).optional(),
  labelEn: vine.string().trim().minLength(1).maxLength(120).optional(),
  icon: vine.string().trim().minLength(1).maxLength(60).optional(),
  sortOrder: vine.number().withoutDecimals().min(0).max(100000).optional(),
  enabled: vine.boolean().optional(),
})
