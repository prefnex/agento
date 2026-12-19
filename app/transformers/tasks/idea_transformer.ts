import { BaseTransformer } from '@adonisjs/core/transformers'
import type AssistantIdea from '#models/assistant_idea'

/** Plain idea row for the `/tasks/ideas` page (K054). */
export interface IdeaResource {
  id: string
  category: string
  title: string
  body: string
  /** Proposed action kind from the stored §6 shape: task | goal. */
  kind: string
  status: string
  snoozedUntil: string | null
  expiresAt: string | null
  createdAt: string | null
}

export type IdeaData = IdeaResource

function kindOf(idea: AssistantIdea): string {
  const action = idea.proposedAction
  if (
    typeof action === 'object' &&
    action !== null &&
    !Array.isArray(action) &&
    typeof (action as Record<string, unknown>).kind === 'string'
  ) {
    return (action as Record<string, unknown>).kind as string
  }
  return 'task'
}

/** Builds the page resource from an idea row; the draft never reaches the page. */
export function toIdeaResource(idea: AssistantIdea): IdeaResource {
  return {
    id: idea.id,
    category: idea.category,
    title: idea.title,
    body: idea.body,
    kind: kindOf(idea),
    status: idea.status,
    snoozedUntil: idea.snoozedUntil?.toISO() ?? null,
    expiresAt: idea.expiresAt?.toISO() ?? null,
    createdAt: idea.createdAt?.toISO() ?? null,
  }
}

/** One open idea card of the `/tasks/ideas` page. */
export default class IdeaTransformer extends BaseTransformer<IdeaResource> {
  toObject(): IdeaData {
    return { ...this.resource }
  }
}
