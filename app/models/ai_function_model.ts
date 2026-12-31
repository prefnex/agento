import { AiFunctionModelSchema } from '#database/schema'

/** The functions whose model the admin can choose (AIM-11), named like the capability they need. */
export const AI_FUNCTIONS = [
  'chat',
  'vision',
  'embedding',
  'realtime',
  'transcribe',
  'speech',
] as const
export type AiFunction = (typeof AI_FUNCTIONS)[number]

/** The functions that speak, so the admin also chooses their voice. */
export const SPEAKING_FUNCTIONS: readonly AiFunction[] = ['realtime', 'speech']

export default class AiFunctionModel extends AiFunctionModelSchema {
  static primaryKey = 'function'
  static selfAssignPrimaryKey = true
}
