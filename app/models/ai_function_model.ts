import { AiFunctionModelSchema } from '#database/schema'

/** The functions whose model the admin can choose (AIM-11), named like the capability they need. */
export const AI_FUNCTIONS = ['chat', 'vision', 'embedding'] as const
export type AiFunction = (typeof AI_FUNCTIONS)[number]

export default class AiFunctionModel extends AiFunctionModelSchema {
  static primaryKey = 'function'
  static selfAssignPrimaryKey = true
}
