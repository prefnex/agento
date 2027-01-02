import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AssistantToolRegistry from '#agent/tools/registry'
import type { AssistantToolTurn, AvailableAssistantPreset } from '#contracts/assistant_tool'
import type { ScreenControlAvailability } from '#contracts/screen_control'
import type { Actor } from '#services/actor'
import ConversationService from '#services/conversations/conversation_service'
import PromptAssembler from '#services/conversations/prompt_assembler'
import MemoryRecallService from '#services/memory/memory_recall_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import { assistantDocumentTexts } from '#services/personalization/assistant_document_texts'
import PersonalizationService from '#services/personalization/personalization_service'
import { presetText } from '#services/personalization/preset_text'
import { isWelcomeRunning } from '#services/personalization/welcome'
import ScreenControlAvailabilityService from '#services/screen_control/screen_control_availability_service'
import SpaceService from '#services/spaces/space_service'

const CONTEXT_LIMIT = 100

/** What the assistant knows when a turn or a voice conversation starts. */
@inject()
export default class TurnContextService {
  constructor(
    private conversations: ConversationService,
    private personalization: PersonalizationService,
    private promptAssembler: PromptAssembler,
    private toolRegistry: AssistantToolRegistry,
    private memoryRecall: MemoryRecallService,
    private spaces: SpaceService,
    private screenControl: ScreenControlAvailabilityService,
    private documents: AssistantDocumentService
  ) {}

  /** System prompt assembly shared by the main loop, K040 resume and K129. */
  async assembleSystemText(
    userId: string,
    locale: string,
    recipient: { timezone: string } | null,
    conversationId: string,
    recall?: { kind: string; queryText: string | null },
    turn: Pick<AssistantToolTurn, 'channel' | 'asksAlways'> = { channel: null },
    deviceId?: string,
    spoken = false
  ): Promise<{
    systemText: string
    availableAssistantPresets: AvailableAssistantPreset[]
    screenControl: ScreenControlAvailability
    isWelcome: boolean
  }> {
    // Together: one of them asks a provider, and the first word waits for all.
    const [profile, presets, ownTexts, memories, spaceContext, screenControl] = await Promise.all([
      this.personalization.getOrProvisionProfile(userId),
      this.personalization.listEnabledPresets(),
      this.documents.storedTexts(userId),
      recall ? this.recallMemories(userId, recall) : [],
      this.spaceContextLines(userId, conversationId),
      this.screenControl.forUser(userId, deviceId),
    ])
    const availableAssistantPresets: AvailableAssistantPreset[] = presets.flatMap((preset) =>
      preset.kind === 'personality' || preset.kind === 'style'
        ? [
            {
              id: preset.id,
              kind: preset.kind,
              label: presetText(preset, locale).label ?? preset.id,
            },
          ]
        : []
    )
    const isWelcome = isWelcomeRunning(profile.welcome, conversationId)
    const systemText = this.promptAssembler.assemble({
      assistantName: profile.assistantName,
      documents: assistantDocumentTexts(ownTexts, profile, presets, locale),
      spaceContext,
      toolHints: this.toolRegistry.promptHints({
        ...turn,
        availableAssistantPresets,
        screenControl,
        isWelcome,
      }),
      screenControl,
      isWelcome,
      memories,
      spoken,
      locale,
      timezone: recipient?.timezone ?? 'UTC',
    })
    return { systemText, availableAssistantPresets, screenControl, isWelcome }
  }

  /**
   * Space descriptor lines for this conversation (K070, SPC-03):
   * every space containing the conversation contributes its name,
   * its description verbatim and its item descriptors only
   * (K070-Q1=A — never bodies or stored summaries), for every
   * containing space (K070-Q2=A). A lookup failure degrades to no
   * block — optional context must never break a turn (the memory
   * recall precedent); space content itself is never logged.
   */
  private async spaceContextLines(userId: string, conversationId: string): Promise<string[]> {
    try {
      const actor: Actor = { userId, via: 'channel' }
      const containing = await this.spaces.spacesContainingConversation(userId, conversationId)
      const lines: string[] = []
      for (const space of containing) {
        const descriptors = await this.spaces.descriptorsForSpace(actor, space.id)
        lines.push(`- ${space.name}${space.description ? `: ${space.description}` : ''}`)
        for (const descriptor of descriptors) {
          const parts: string[] = [descriptor.itemType]
          if (descriptor.status) {
            parts.push(descriptor.status)
          }
          if (!descriptor.available) {
            parts.push('unavailable')
          }
          const when = descriptor.updatedAt ?? descriptor.createdAt
          if (when) {
            parts.push(when)
          }
          lines.push(`  - ${descriptor.title ?? descriptor.itemId} (${parts.join(', ')})`)
        }
      }
      return lines
    } catch (error) {
      logger.use('app').warn(
        {
          userId,
          reason: 'space_context_failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Space context lookup failed; the turn continues without it'
      )
      return []
    }
  }

  /**
   * Hybrid memory recall for this turn (K043, PRV-03): temporary
   * conversations never receive recalled memories, and any recall
   * failure degrades to no block — recall must never break a turn.
   * When the caller has no latest-message text at hand (approval
   * resume), the newest user message in the merged context is the
   * query. Memory content itself is never logged.
   */
  private async recallMemories(
    userId: string,
    recall: { kind: string; queryText: string | null }
  ): Promise<Array<{ type: string; content: string }>> {
    if (recall.kind === 'temporary') {
      return []
    }
    try {
      let queryText = recall.queryText
      if (queryText === null) {
        const context = await this.conversations.getContextMessages(userId, {
          limit: CONTEXT_LIMIT,
        })
        const latestUser = [...context].reverse().find((message) => message.role === 'user')
        queryText = latestUser?.content ?? ''
      }
      return await this.memoryRecall.recall(userId, queryText)
    } catch (error) {
      logger.use('app').warn(
        {
          userId,
          reason: 'memory_recall_failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        'Memory recall failed; the turn continues without recalled memories'
      )
      return []
    }
  }
}
