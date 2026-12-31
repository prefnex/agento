import { AiModelSchema } from '#database/schema'

export const AI_CAPABILITIES = [
  'chat',
  'vision',
  'embedding',
  'transcribe',
  'speech',
  'tools',
  'reasoning',
  'image',
  'realtime',
] as const
export type AiCapability = (typeof AI_CAPABILITIES)[number]

export default class AiModel extends AiModelSchema {}
