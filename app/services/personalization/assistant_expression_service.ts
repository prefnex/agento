import { inject } from '@adonisjs/core'
import { LiveUpdates, type AssistantExpression } from '#contracts/live_updates'
import type { Actor } from '#services/actor'

/** Tools that only decorate the chat: running one is not work to act out. */
const SILENT_TOOLS: ReadonlySet<string> = new Set([
  'show_expression',
  'react_to_message',
  'load_tools',
])

const LOOKUP_TOOL = /(^|_)(find|search|read|list|query|status|insights|resolve)(_|$)/

/**
 * What the character does while a tool runs (ACC-36): looks things up
 * with the magnifier, or works on the laptop for anything that makes or
 * changes something. Null for tools that are not work.
 */
export function expressionForTool(toolName: string): AssistantExpression | null {
  if (SILENT_TOOLS.has(toolName)) {
    return null
  }
  return LOOKUP_TOOL.test(toolName) ? 'searching' : 'coding'
}

/**
 * The assistant's own choice of expression (ACC-36). Shown live on the
 * user's open pages only; nothing is stored.
 */
@inject()
export default class AssistantExpressionService {
  constructor(private liveUpdates: LiveUpdates) {}

  show(actor: Actor, expression: AssistantExpression, hold: boolean): void {
    this.liveUpdates.assistantExpression(actor.userId, { source: 'assistant', expression, hold })
  }
}
