import { createHash, randomBytes } from 'node:crypto'
import i18nManager from '@adonisjs/i18n/services/main'
import logger from '@adonisjs/core/services/logger'
import { type ApiStateStore } from '#contracts/api_state_store'
import type { AiToolDefinition } from '#contracts/ai_gateway'
import type { VoiceLink, VoiceLinkHandler } from '#contracts/voice_link'
import VoiceRefusedException from '#exceptions/voice/voice_refused_exception'
import type DeviceService from '#services/account/device_service'
import type UserRecipientService from '#services/account/user_recipient_service'
import type { Actor } from '#services/actor'
import type PromptAssembler from '#services/conversations/prompt_assembler'
import type WebChatService from '#services/conversations/web_chat_service'
import type AssistantDocumentService from '#services/personalization/assistant_document_service'
import { assistantDocumentTexts } from '#services/personalization/assistant_document_texts'
import { isWelcomeRunning } from '#services/personalization/welcome'
import type PersonalizationService from '#services/personalization/personalization_service'
import type RealtimeVoiceService from '#services/voice/realtime_voice_service'
import type VoiceSettingsService from '#services/settings/voice_settings_service'
import { spokenLanguage, type EarlierMessage } from '#services/voice/spoken_language'
import type SpokenToolsService from '#services/conversations/spoken_tools_service'
import { USE_TOOL, type SpokenTools } from '#services/conversations/spoken_tools_service'
import VoiceConversation from '#services/voice/voice_conversation'

const TICKET_KIND = 'voice_ticket'
/** The client connects right after it gets the ticket (LVC-03). */
export const VOICE_TICKET_SECONDS = 30
const DEVICE_CHECK_MS = 30_000
const ASSISTANT_TOOL = 'ask_assistant'
/** Enough to know what is being talked about, and little to read before the first word. */
const EARLIER_MESSAGES = 16
const EARLIER_CHARACTERS = 400

interface Ticket {
  actor: Actor
  conversationId: string
  /** The device that must stay signed in, of the app or the site. */
  deviceId: string | null
}

export interface VoiceTimes {
  /** Nobody speaks for this long and it closes (P005 ACC-39). */
  idleMs: number
  /** The assistant's answer is late after this, and comes in the chat only. */
  replyMs: number
  pollMs: number
}

function ticketKey(ticket: string): string {
  return createHash('sha256').update(ticket).digest('hex')
}

/**
 * Live voice conversations of the site and the app (T308). One instance for
 * the web process: it knows which conversations are open.
 */
export default class VoiceConversationService {
  private open = new Map<string, VoiceConversation>()
  /** Ended, with the last words still on their way to the chat. */
  private closing = new Set<Promise<void>>()
  private times: VoiceTimes = { idleMs: 120_000, replyMs: 180_000, pollMs: 400 }

  constructor(
    private voice: RealtimeVoiceService,
    private webChat: WebChatService,
    private tickets: ApiStateStore,
    private devices: DeviceService,
    private recipients: UserRecipientService,
    private personalization: PersonalizationService,
    private prompts: PromptAssembler,
    private documents: AssistantDocumentService,
    private settings: VoiceSettingsService,
    private spokenTools: SpokenToolsService
  ) {}

  /** Test seam: shorter waits. */
  setTimesForTesting(times: Partial<VoiceTimes>): void {
    this.times = { ...this.times, ...times }
  }

  isAvailable(): Promise<boolean> {
    return this.voice.isAvailable()
  }

  /** A ticket that opens one conversation, once, on this chat of this user (LVC-03). */
  async createTicket(
    actor: Actor,
    conversationId: string,
    deviceId: string | null
  ): Promise<{ ticket: string; expiresInSeconds: number }> {
    await this.webChat.assertCanWrite(actor, conversationId)
    if (!(await this.voice.isAvailable())) {
      throw new VoiceRefusedException('not_set_up')
    }
    this.assertNoneOpen(actor)
    await this.voice.assertAllowed(actor)

    const ticket = randomBytes(32).toString('base64url')
    const value: Ticket = { actor, conversationId, deviceId }
    await this.tickets.put(TICKET_KIND, ticketKey(ticket), value, VOICE_TICKET_SECONDS)
    return { ticket, expiresInSeconds: VOICE_TICKET_SECONDS }
  }

  /** Starts the conversation of a ticket, or ends the link with the reason. */
  async connect(ticket: string, link: VoiceLink): Promise<VoiceLinkHandler | null> {
    const found = (await this.tickets.take(TICKET_KIND, ticketKey(ticket))) as Ticket | null
    if (!found || this.open.has(found.actor.userId)) {
      link.end('refused')
      return null
    }
    const { actor, conversationId, deviceId } = found
    const { userId } = actor

    let deviceTimer: NodeJS.Timeout | undefined
    let tools: SpokenTools | null = null
    const conversation = new VoiceConversation(
      { userId, conversationId },
      link,
      {
        store: (role, text) => this.webChat.storeSpoken(actor, conversationId, role, text),
        ask: (messageId, signal) => this.ask(actor, conversationId, messageId, signal),
        use: async (call, request) =>
          (await tools?.use(call, request)) ?? { error: 'unknown_tool' },
        saidAll: async (said) => tools?.close(said),
      },
      this.times.idleMs,
      () => {
        clearInterval(deviceTimer)
        this.open.delete(userId)
        const stored = conversation.whenFinished().finally(() => this.closing.delete(stored))
        this.closing.add(stored)
      },
      ASSISTANT_TOOL
    )
    this.open.set(userId, conversation)
    if (deviceId) {
      deviceTimer = setInterval(() => {
        this.devices.verifyAndTouchSessionDevice(userId, deviceId).then(
          (signedIn) => signedIn || conversation.end('signed_out'),
          (error: unknown) =>
            logger.use('app').warn({ err: error, userId }, 'Voice device check failed')
        )
      }, DEVICE_CHECK_MS)
    }

    void this.start(actor, conversationId, conversation, (opened) => (tools = opened))
    return conversation
  }

  /** Ends every open conversation, for a restart, and waits until they are stored. */
  async endAll(): Promise<void> {
    for (const conversation of [...this.open.values()]) conversation.end('restart')
    await Promise.allSettled([...this.closing])
  }

  private async start(
    actor: Actor,
    conversationId: string,
    conversation: VoiceConversation,
    onTools: (tools: SpokenTools) => void
  ): Promise<void> {
    try {
      const earlier = await this.webChat.recentWords(actor, conversationId, EARLIER_MESSAGES)
      const { locale, instructions, voice, directions, language, tools } = await this.instructions(
        actor,
        conversationId,
        earlier
      )
      if (tools) onTools(tools)
      conversation.begin(
        await this.voice.open(actor, {
          instructions,
          language,
          voice,
          directions,
          tools: tools?.tools ?? [this.assistantTool(locale)],
          assistantTool: ASSISTANT_TOOL,
          onEvent: (event) => conversation.receive(event),
          onRefused: () => conversation.end('allowance'),
        })
      )
    } catch (error) {
      if (error instanceof VoiceRefusedException) {
        conversation.end('allowance')
        return
      }
      logger
        .use('app')
        .warn({ err: error, userId: actor.userId }, 'A voice conversation could not be opened')
      conversation.end('failed')
    }
  }

  private assertNoneOpen(actor: Actor): void {
    if (this.open.has(actor.userId)) {
      throw new VoiceRefusedException('already_open')
    }
  }

  /** The ordinary turn does the work (LVC-06); its answer is read from the chat. */
  private async ask(
    actor: Actor,
    conversationId: string,
    messageId: string,
    signal: AbortSignal
  ): Promise<string> {
    await this.webChat.requestReply(actor, conversationId, messageId)
    const deadline = Date.now() + this.times.replyMs
    while (!signal.aborted && Date.now() < deadline) {
      const reply = await this.webChat.findReply(actor, conversationId, messageId)
      if (reply !== null) return reply
      await new Promise((resolve) => setTimeout(resolve, this.times.pollMs))
    }
    const recipient = await this.recipients.findRecipientById(actor.userId)
    return i18nManager.locale(recipient?.locale ?? 'en').t('common.assistant.voice.late')
  }

  private async instructions(
    actor: Actor,
    conversationId: string,
    earlier: readonly EarlierMessage[]
  ): Promise<{
    /** The language of what is said to the model. */
    locale: string
    instructions: string
    voice: string | null
    directions: string
    language: string | undefined
    /** Only when the voice model does the work itself (LVC-06). */
    tools: SpokenTools | null
  }> {
    const { userId } = actor
    const [recipient, profile, presets, ownTexts, worker] = await Promise.all([
      this.recipients.findRecipientById(userId),
      this.personalization.getOrProvisionProfile(userId),
      this.personalization.listEnabledPresets(),
      this.documents.storedTexts(userId),
      this.settings.getWorker(),
    ])
    // An Arabic chat is spoken to in Arabic, whatever the screens are in (LVC-11).
    const language = spokenLanguage(recipient?.locale ?? 'en', earlier)
    const locale = language ?? recipient?.locale ?? 'en'
    const timezone = recipient?.timezone ?? 'UTC'
    const tools =
      worker === 'direct'
        ? await this.spokenTools.open(actor, conversationId, { locale, timezone })
        : null
    const system =
      tools?.systemText ??
      this.prompts.assemble({
        assistantName: profile.assistantName,
        documents: assistantDocumentTexts(ownTexts, profile, presets, locale),
        spoken: true,
        locale,
        timezone,
      })
    const i18n = i18nManager.locale(locale)
    const directions = i18n.t('common.assistant.voice.manner')
    const lines = [
      system,
      tools
        ? i18n.t('common.assistant.voice.directInstructions', {
            use: USE_TOOL,
          })
        : i18n.t('common.assistant.voice.instructions', { tool: ASSISTANT_TOOL }),
      directions,
    ]
    if (!tools && isWelcomeRunning(profile.welcome, conversationId)) {
      lines.push(i18n.t('common.assistant.voice.welcome', { tool: ASSISTANT_TOOL }))
    }
    if (earlier.length > 0) {
      lines.push(i18n.t('common.assistant.voice.earlier'))
      for (const { role, text: said } of earlier) {
        const who = i18n.t(`common.assistant.voice.${role === 'user' ? 'user' : 'you'}`)
        lines.push(`${who}: ${JSON.stringify(said.slice(0, EARLIER_CHARACTERS))}`)
      }
    }
    return {
      locale,
      instructions: lines.join('\n'),
      voice: profile.voice,
      directions,
      language,
      tools,
    }
  }

  private assistantTool(locale: string): AiToolDefinition {
    const i18n = i18nManager.locale(locale)
    return {
      name: ASSISTANT_TOOL,
      description: i18n.t('common.assistant.voice.tool'),
      parametersSchema: {
        type: 'object',
        properties: {
          request: { type: 'string', description: i18n.t('common.assistant.voice.request') },
        },
        required: ['request'],
        additionalProperties: false,
      },
    }
  }
}
