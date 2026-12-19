import { BaseTransformer } from '@adonisjs/core/transformers'
import type { DigestResource } from '#services/monitoring/monitor_service'

/** Plain monitor row produced by the schedule read side (K057). */
export interface MonitorResource {
  id: string
  kind: string
  label: string
  conditionSummary: string
  status: string
  checkEveryMinutes: number
  nextCheckAt: string | null
  endsAt: string | null
  lastStateText: string | null
  hasAction: boolean
  actionSummary: string | null
  createdAt: string | null
  updatedAt: string | null
}

export type MonitorData = MonitorResource

/** One monitor row of the `/schedule` monitors tab (screens §3.7). */
export default class MonitorTransformer extends BaseTransformer<MonitorResource> {
  toObject(): MonitorData {
    return { ...this.resource }
  }
}

export type { DigestResource }
