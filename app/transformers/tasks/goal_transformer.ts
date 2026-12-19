import { BaseTransformer } from '@adonisjs/core/transformers'

/** Plain goal row produced by the tasks read side (K052). */
export interface GoalResource {
  id: string
  title: string
  status: string
  progressPercent: number
  category: {
    id: string
    key: string
    label: Record<string, string>
    icon: string
  } | null
  linkedTaskCount: number
  nextReportAt: string | null
  lastUpdateAt: string | null
  createdAt: string | null
}

export type GoalData = GoalResource

/** One goal card of the `/tasks` goals tab. */
export default class GoalTransformer extends BaseTransformer<GoalResource> {
  toObject(): GoalData {
    return { ...this.resource }
  }
}
