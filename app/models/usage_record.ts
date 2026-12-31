import { UsageRecordSchema } from '#database/schema'

export const USAGE_KINDS = [
  'chat',
  'embedding',
  'transcribe',
  'speech',
  'vision',
  'web_search',
  'monitor_check',
  'realtime',
] as const
export type UsageKind = (typeof USAGE_KINDS)[number]

export default class UsageRecord extends UsageRecordSchema {}
