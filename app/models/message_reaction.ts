import { scope } from '@adonisjs/lucid/orm'
import { MessageReactionSchema } from '#database/schema'

export const REACTION_ACTORS = ['user', 'assistant'] as const
export type ReactionActor = (typeof REACTION_ACTORS)[number]

export default class MessageReaction extends MessageReactionSchema {
  static forUser = scope((query, userId: string) => {
    query.where('user_id', userId)
  })
}
