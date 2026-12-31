import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import AiGateway from '#contracts/ai_gateway'
import { MEMORY_TYPES, type MemoryType } from '#models/memory'
import type { Actor } from '#services/actor'
import UserRecipientService from '#services/account/user_recipient_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import ThemeService from '#services/appearance/theme_service'
import MemoryService, { type MemoryResource } from '#services/memory/memory_service'
import MemorySavePolicy, { type MemoryCandidate } from '#services/memory/memory_save_policy'

/** Conversation kinds extraction may run for (PRV-03: never `temporary`). */
export const EXTRACTION_CONVERSATION_KINDS = ['main', 'side', 'channel'] as const

/**
 * Deterministic remember-imperative patterns (ar/en), ANCHORED to
 * the start of the normalized text (trim + whitespace collapsed,
 * K044-R2): only a turn that STARTS with the imperative counts as an
 * explicit instruction to save ("افتكر إن…" / "Remember that…"), so
 * the turn's candidates are explicit even if the model forgets to
 * flag them — and the turn extracts even with auto-save off
 * (PRV-02). Negations never anchor ("لا تفتكر…", "I don't
 * remember…"), questions never qualify (any '؟'/'?' disqualifies),
 * and mid-sentence mentions ("كنت عايز أفتكر إن…") never count.
 * Propagation: an anchored qualifying instruction covers the whole
 * turn — the turn is the instruction unit.
 */
export const EXPLICIT_REMEMBER_PATTERNS: readonly RegExp[] = [
  /^(?:افتكر|افتكري|اذكر|تذكّر|تذكر|تذكري|خليك فاكر|خليكي فاكرة|احفظ(?:ي)?\s+(?:إن|ان)|سجّل?\s+(?:إن|ان)|دوّن\s+(?:إن|ان))(?=\s|$)/,
  /^remember\b/i,
  /^keep in mind\b/i,
  /^note that\b/i,
]

export function isExplicitRememberInstruction(text: string): boolean {
  const normalized = text.trim().replace(/\s+/g, ' ')
  if (!normalized || normalized.includes('؟') || normalized.includes('?')) {
    return false
  }
  return EXPLICIT_REMEMBER_PATTERNS.some((pattern) => pattern.test(normalized))
}

/**
 * Short chat replies that confirm/dismiss the earliest pending
 * memory from the same conversation (K044 deterministic path):
 * matched against the whole normalized reply, ar + en.
 */
export const MEMORY_CONFIRM_AFFIRMATIVE_REPLIES: readonly string[] = [
  'أيوه',
  'ايوه',
  'أيوة',
  'ايوة',
  'تمام',
  'احفظ',
  'احفظها',
  'موافق',
  'موافقة',
  'اوافق',
  'نعم',
  'حسناً',
  'حسنا',
  'أكيد',
  'اكيد',
  'ماشي',
  'yes',
  'ok',
  'okay',
  'save',
  'save it',
  'confirm',
  'sure',
  'yep',
  'yeah',
]

export const MEMORY_CONFIRM_NEGATIVE_REPLIES: readonly string[] = [
  'لأ',
  'لا',
  'لاء',
  'لأ شكراً',
  'لا شكراً',
  'بلاش',
  'متحفظش',
  'ما تحفظش',
  'لا تحفظ',
  'إلغاء',
  'الغي',
  'no',
  'nope',
  'no thanks',
  "don't",
  'dont',
  'cancel',
  'skip',
  'forget it',
  'dismiss',
]

function normalizeShortReply(text: string): string {
  return text
    .trim()
    .replace(/[ً-ٟ]/g, '')
    .toLowerCase()
    .replace(/[.。!?！؟,،;؛:：\s]+$/u, '')
    .trim()
}

export function shortReplyDecision(text: string): 'yes' | 'no' | null {
  const normalized = normalizeShortReply(text)
  if (MEMORY_CONFIRM_AFFIRMATIVE_REPLIES.includes(normalized)) {
    return 'yes'
  }
  if (MEMORY_CONFIRM_NEGATIVE_REPLIES.includes(normalized)) {
    return 'no'
  }
  return null
}

/** Burst bound (K044-R7): extraction reads at most this many of the turn's user messages. */
export const EXTRACTION_MAX_USER_MESSAGES = 20
/** Burst bound (K044-R7): concatenated user-side text is capped at this many chars. */
export const EXTRACTION_MAX_USER_TEXT_CHARS = 4000

export interface MemoryExtractionInput {
  userId: string
  conversationId: string
  /** K039 run (task) id; the processed-run marker + usage correlation. */
  runId: string
  /** ALL user messages merged into the turn (burst, QL-12), in order. */
  userMessageIds: readonly string[]
  assistantMessageId: string
}

export interface MemoryExtractionResult {
  outcome:
    | 'extracted'
    | 'skipped_kind'
    | 'skipped_processed'
    | 'skipped_auto_save_off'
    | 'skipped_turn'
    | 'dropped_malformed'
    | 'confirmed_pending'
    | 'dismissed_pending'
  saved: MemoryResource[]
  pending: MemoryResource[]
  updated: MemoryResource[]
}

const EMPTY: Omit<MemoryExtractionResult, 'outcome'> = { saved: [], pending: [], updated: [] }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const EXTRACTION_INSTRUCTIONS: Record<string, string> = {
  en: [
    'You extract durable memories about the user from one chat turn.',
    'Return ONLY a JSON object: {"candidates":[{"type":"preference|fact|commitment|person","content":"...","sensitive":true|false,"explicit":true|false}]}.',
    "- type: preference (likes/habits), fact (durable facts), commitment (appointments/promises/deadlines), person (people in the user's life).",
    "- content: one short third-person statement in the user's language, worth recalling in future conversations. Skip greetings, questions, and anything already asked rather than stated.",
    '- sensitive: true for health, religion, money/finances, or identifying data (IDs, addresses, phone numbers, credentials-adjacent facts); false otherwise. What to call the user, and their job, are not sensitive.',
    '- explicit: true when the user explicitly instructed you to remember the item ("افتكر إن…", "remember that…", "keep in mind…").',
    '- Never extract statements about the assistant itself (its name, personality, or how it should talk): those are personalization, not memories about the user — including when phrased as a remember-imperative.',
    'If nothing durable was stated, return {"candidates":[]}. Never invent facts that neither message states.',
  ].join('\n'),
  ar: [
    'إنت بتستخرج ذكريات دائمة عن المستخدم من دور دردشة واحد.',
    'رجّع JSON object واحد بس: {"candidates":[{"type":"preference|fact|commitment|person","content":"...","sensitive":true|false,"explicit":true|false}]}.',
    '- type: تفضيل (preference)، معلومة دائمة (fact)، موعد/التزام (commitment)، شخص (person).',
    '- content: جملة قصيرة بصيغة الغائب بلغة المستخدم، تنفع تتفتكر في محادثات جاية. تجاهل التحيات والأسئلة وأي حاجة اتسأل عنها بدل ما تتقال كمعلومة.',
    '- sensitive: true لو المعلومة فيها صحة أو دين أو فلوس أو بيانات تعريفية (بطاقات، عناوين، أرقام تليفونات)؛ غير كده false. الاسم اللي ينادوه بيه وشغله مش معلومات حساسة.',
    '- explicit: true لو المستخدم طلب صراحة إنك تفتكر المعلومة دي ("افتكر إن…"، "خليك فاكر…").',
    '- ما تستخرجش أبداً أي كلام عن المساعد نفسه (اسمه، شخصيته، أو طريقة كلامه): ده تخصيص للمساعد مش ذكريات عن المستخدم — حتى لو جه بصيغة أمر بالتذكّر زي "افتكر إن…".',
    'لو مفيش حاجة دائمة اتقالت، رجّع {"candidates":[]}. ما تخترعش معلومات مش موجودة في أي رسالة.',
  ].join('\n'),
}

/**
 * Strict candidate validation over the model's JSON: unknown top
 * shape drops the whole extraction (keyed warn, no crash); a single
 * malformed candidate is skipped while its valid siblings save.
 */
function parseCandidates(raw: string): MemoryCandidate[] | null {
  const fenced = raw.replace(/```(?:json)?/gi, '').trim()
  const start = fenced.indexOf('{')
  const end = fenced.lastIndexOf('}')
  if (start < 0 || end <= start) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(fenced.slice(start, end + 1))
  } catch {
    return null
  }
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.candidates)) {
    return null
  }
  const candidates: MemoryCandidate[] = []
  for (const entry of parsed.candidates) {
    if (!isPlainRecord(entry)) {
      continue
    }
    const type = entry.type
    const content = typeof entry.content === 'string' ? entry.content.trim() : ''
    if (
      typeof type !== 'string' ||
      !(MEMORY_TYPES as readonly string[]).includes(type) ||
      content.length === 0 ||
      content.length > 2000
    ) {
      continue
    }
    // K044-R10 fail-safe sensitive parse: sensitive unless the field
    // is literal boolean `false` (absent ⇒ sensitive) — the same
    // aligned semantics as the K045 import parse, so a fuzzy model
    // answer can never silently downgrade a health/money fact into
    // an automatic save. `explicit` stays strict-true-only: consent
    // is never inferred from a loose truthy.
    candidates.push({
      type: type as MemoryType,
      content,
      sensitive: entry.sensitive !== false,
      explicit: entry.explicit === true,
    })
  }
  return candidates
}

/**
 * Automatic memory extraction from chat (K044, P006 MEM-04/06/07,
 * P011 PRV-02/03): runs as the `memory.extract_from_turn` job after
 * a completed main/side/channel turn. The completed turn pair goes
 * to the K037 gateway as a plain completion whose JSON reply is
 * parsed strictly (no structured-output mode exists on the gateway
 * — the instruction demands JSON-only and the parse is the
 * contract); candidates then flow through {@link MemorySavePolicy}.
 *
 * Idempotency: a `memory_extraction` step on the K039 run row marks
 * the run processed, so a redelivered job never re-extracts; the
 * policy's content-hash dedupe is the backstop. Gateway failures
 * rethrow for the job's bounded BullMQ retries (attempts: 2) and
 * extraction loss never blocks the conversation that already
 * completed. Malformed model output drops with a keyed warn.
 */
@inject()
export default class MemoryExtractionService {
  constructor(
    private gateway: AiGateway,
    private conversations: ConversationService,
    private recipients: UserRecipientService,
    private outbound: OutboundDeliveryService,
    private theme: ThemeService,
    private memories: MemoryService,
    private savePolicy: MemorySavePolicy
  ) {}

  async extractFromTurn(input: MemoryExtractionInput): Promise<MemoryExtractionResult> {
    const actor: Actor = { userId: input.userId, via: 'job' }
    const conversation = await this.conversations.getConversationForUser(
      input.userId,
      input.conversationId
    )
    if (!(EXTRACTION_CONVERSATION_KINDS as readonly string[]).includes(conversation.kind)) {
      return { outcome: 'skipped_kind', ...EMPTY }
    }

    // Burst turns (K044-R7): the payload carries every user message
    // the run merged; their texts concatenate (bounded by
    // EXTRACTION_MAX_USER_MESSAGES / EXTRACTION_MAX_USER_TEXT_CHARS)
    // as the user side of the extraction.
    const foundMessages = await Promise.all(
      input.userMessageIds
        .slice(0, EXTRACTION_MAX_USER_MESSAGES)
        .map((id) => this.conversations.findMessageForUser(input.userId, id))
    )
    const userMessages = foundMessages.flatMap((message) =>
      message !== null &&
      message.conversationId === input.conversationId &&
      message.role === 'user' &&
      (message.content?.trim() ?? '').length > 0
        ? [message]
        : []
    )
    if (userMessages.length === 0) {
      return { outcome: 'skipped_turn', ...EMPTY }
    }
    const firstUserMessage = userMessages[0]
    const userText = userMessages
      .map((message) => message.content?.trim() ?? '')
      .join('\n')
      .slice(0, EXTRACTION_MAX_USER_TEXT_CHARS)

    // Claim FIRST (K044-R6): a redelivered run that loses the claim
    // does nothing at all — no second chat-text decision, no second
    // extraction. Tradeoff: a crash after the claim but before the
    // decision below loses that turn's text-confirm; the card
    // buttons and the dashboard pending section remain as fallbacks,
    // and exactly-once wins over retrying a spoken "تمام".
    const stepId = await this.conversations.claimMemoryExtractionRun(input.userId, input.runId)
    if (stepId === null) {
      return { outcome: 'skipped_processed', ...EMPTY }
    }

    // Deterministic chat-text path (K044 step 3): a short yes/no
    // reply confirms/dismisses the EARLIEST pending memory from this
    // conversation whose ask is ADJACENT to this turn (K044-R5: the
    // ask card is the latest assistant message before the current
    // user message, with no other user message in between), and the
    // turn does not extract.
    const decision = shortReplyDecision(userText)
    if (decision) {
      const pending = await this.memories.listPending(input.userId)
      for (const candidate of pending) {
        if (!candidate.sourceMessageId) {
          continue
        }
        const origin = await this.conversations.findMessageForUser(
          input.userId,
          candidate.sourceMessageId
        )
        if (origin?.conversationId !== input.conversationId) {
          continue
        }
        if (!(await this.isAskAdjacent(input, candidate.id, firstUserMessage.id))) {
          continue
        }
        if (decision === 'yes') {
          await this.memories.confirmPending(actor, candidate.id)
        } else {
          await this.memories.dismissPending(actor, candidate.id)
        }
        await this.markProcessedStep(
          input,
          stepId,
          decision === 'yes' ? 'confirmed_pending' : 'dismissed_pending',
          0,
          0,
          0
        )
        return {
          outcome: decision === 'yes' ? 'confirmed_pending' : 'dismissed_pending',
          ...EMPTY,
        }
      }
    }

    const explicitDeterministic = isExplicitRememberInstruction(userText)
    if (!explicitDeterministic && !(await this.theme.isAutoMemoryEnabled(input.userId))) {
      await this.markProcessedStep(input, stepId, 'skipped_auto_save_off', 0, 0, 0)
      return { outcome: 'skipped_auto_save_off', ...EMPTY }
    }

    const assistantMessage = await this.conversations.findMessageForUser(
      input.userId,
      input.assistantMessageId
    )
    const assistantText = assistantMessage?.content?.trim() ?? ''
    if (
      !assistantMessage ||
      assistantMessage.conversationId !== input.conversationId ||
      assistantMessage.role !== 'assistant' ||
      assistantText.length === 0
    ) {
      await this.markProcessedStep(input, stepId, 'skipped_turn', 0, 0, 0)
      return { outcome: 'skipped_turn', ...EMPTY }
    }

    const recipient = await this.recipients.findRecipientById(input.userId)
    const locale = recipient?.locale ?? 'en'
    const instruction = EXTRACTION_INSTRUCTIONS[locale] ?? EXTRACTION_INSTRUCTIONS.en

    // A gateway failure rethrows: BullMQ retries (attempts: 2) then
    // drops, and the claim step stays unprocessed so the retry runs.
    const completion = await this.gateway.generateText({
      userId: input.userId,
      taskId: input.runId,
      messages: [
        { role: 'system', content: instruction },
        {
          role: 'user',
          content: JSON.stringify({ userMessage: userText, assistantMessage: assistantText }),
        },
      ],
    })

    const candidates = parseCandidates(completion.text)
    if (candidates === null) {
      logger.use('app').warn(
        {
          userId: input.userId,
          conversationId: input.conversationId,
          runId: input.runId,
          reason: 'memory_extraction_malformed',
        },
        'Memory extraction dropped: malformed model output'
      )
      await this.markProcessedStep(input, stepId, 'dropped_malformed', 0, 0, 0)
      return { outcome: 'dropped_malformed', ...EMPTY }
    }

    const explicitCandidates = candidates.map((candidate) => ({
      ...candidate,
      explicit: candidate.explicit || explicitDeterministic,
    }))
    const results = await this.savePolicy.saveCandidates(actor, explicitCandidates, {
      source: 'chat',
      sourceMessageId: firstUserMessage.id,
    })

    const saved = results
      .filter((result) => result.outcome === 'saved' && result.memory)
      .map((result) => result.memory as MemoryResource)
    const updated = results
      .filter((result) => result.outcome === 'updated' && result.memory)
      .map((result) => result.memory as MemoryResource)
    const pending = results
      .filter((result) => result.outcome === 'pending' && result.memory)
      .map((result) => result.memory as MemoryResource)

    for (const memory of pending) {
      await this.askConfirmation(actor, input, locale, memory)
    }

    await this.markProcessedStep(
      input,
      stepId,
      'extracted',
      saved.length,
      pending.length,
      updated.length
    )
    return { outcome: 'extracted', saved, pending, updated }
  }

  /** Append the in-chat `memory_confirm` card + Telegram buttons (MEM-04 ask). */
  private async askConfirmation(
    actor: Actor,
    input: MemoryExtractionInput,
    locale: string,
    memory: MemoryResource
  ): Promise<void> {
    const t = (key: string) => i18nManager.locale(locale).t(key, { content: memory.content })
    const askText = t('conversations.chats.memoryConfirmAsk')
    await this.conversations.appendMessage(actor, {
      conversationId: input.conversationId,
      role: 'assistant',
      inputType: 'text',
      content: askText,
      card: { type: 'memory_confirm', id: memory.id },
    })

    const conversation = await this.conversations.getConversationForUser(
      input.userId,
      input.conversationId
    )
    if (!conversation.channelIdentityId) {
      return
    }
    const identity = await this.outbound.findOutboundIdentityById(
      input.userId,
      conversation.channelIdentityId
    )
    if (!identity) {
      return
    }
    await this.outbound
      .send(identity, askText, {
        kind: 'notification',
        buttons: [
          {
            label: i18nManager.locale(locale).t('memory.pending.confirm'),
            callbackData: `memory_confirm:yes:${memory.id}`,
          },
          {
            label: i18nManager.locale(locale).t('memory.pending.dismiss'),
            callbackData: `memory_confirm:no:${memory.id}`,
          },
        ],
      })
      .catch((error: unknown) => {
        logger.use('app').warn(
          {
            userId: input.userId,
            conversationId: input.conversationId,
            reason: 'memory_confirm_send_failed',
            errName: error instanceof Error ? error.name : 'UnknownError',
          },
          'Sensitive-memory confirmation could not be sent to the channel; the chat card remains'
        )
      })
  }

  /**
   * Adjacency (K044-R5), structural over the conversation history:
   * the pending memory's ask card must be the latest ASSISTANT
   * message before the current user message, with no other user (or
   * assistant) message in between — a "تمام" sent after the user has
   * moved on to another topic must not confirm a stale ask. System
   * messages in between do not break adjacency. An ask older than
   * the fetched history window (200) reads as not adjacent; the
   * card buttons and dashboard section remain available.
   */
  private async isAskAdjacent(
    input: MemoryExtractionInput,
    memoryId: string,
    currentUserMessageId: string
  ): Promise<boolean> {
    const history = await this.conversations.getHistory(input.userId, input.conversationId, {
      limit: 200,
    })
    const currentIndex = history.findIndex((message) => message.id === currentUserMessageId)
    if (currentIndex < 0) {
      return false
    }
    const askIndex = history.findIndex(
      (message) =>
        message.role === 'assistant' &&
        isPlainRecord(message.card) &&
        message.card.type === 'memory_confirm' &&
        message.card.id === memoryId
    )
    if (askIndex < 0 || askIndex >= currentIndex) {
      return false
    }
    return history
      .slice(askIndex + 1, currentIndex)
      .every((message) => message.role !== 'user' && message.role !== 'assistant')
  }

  private async markProcessedStep(
    input: MemoryExtractionInput,
    stepId: string,
    outcome: string,
    saved: number,
    pending: number,
    updated: number
  ): Promise<void> {
    await this.conversations.markMemoryExtractionProcessed(input.userId, stepId, {
      status: 'processed',
      outcome,
      saved,
      pending,
      updated,
    })
  }
}
