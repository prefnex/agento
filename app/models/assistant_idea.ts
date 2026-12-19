import { scope } from '@adonisjs/lucid/orm'
import { AssistantIdeaSchema } from '#database/schema'

/** Idea lifecycle states (database.md §6), mirrored by the migration CHECK. */
export const ASSISTANT_IDEA_STATUSES = [
  'suggested',
  'started',
  'dismissed',
  'snoozed',
  'expired',
] as const
export type AssistantIdeaStatus = (typeof ASSISTANT_IDEA_STATUSES)[number]

export default class AssistantIdea extends AssistantIdeaSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
