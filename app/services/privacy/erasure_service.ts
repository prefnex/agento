import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import DeletionRequestRepository from '#repositories/privacy/deletion_request_repository'
import { ERASURE_SCOPES, type ErasureScope } from '#models/deletion_request'
import ActivityService from '#services/activity/activity_service'
import MemoryService, { type MemoryResource } from '#services/memory/memory_service'
import MemoryRecallService from '#services/memory/memory_recall_service'
import MemoryImportService from '#services/memory/memory_import_service'
import PersonalizationService from '#services/personalization/personalization_service'
import ConversationService from '#services/conversations/conversation_service'
import OutboundDeliveryService from '#services/channels/outbound_delivery_service'
import UserSecretService from '#services/secrets/user_secret_service'
import ApprovalService from '#services/approvals/approval_service'
import ThemeService from '#services/appearance/theme_service'
import GoalService from '#services/tasks/goal_service'
import AssistantIdeasService from '#services/tasks/assistant_ideas_service'
import NotificationService from '#services/tasks/notification_service'
import ReminderService from '#services/schedule/reminder_service'
import MonitorService from '#services/monitoring/monitor_service'
import FeedService from '#services/feed/feed_service'
import ConnectionService from '#services/connections/connection_service'
import SpaceService from '#services/spaces/space_service'
import VaultKeyService from '#services/keys/vault_key_service'
import ReauthService from '#services/account/reauth_service'
import UserRecipientService from '#services/account/user_recipient_service'
import InstanceSettingStoreService from '#services/settings/instance_setting_store_service'
import type { Actor } from '#services/actor'
import ResourcePolicy, { tightestLimit } from '#contracts/extensions/resource_policy'
import InvalidEraseConfirmationException from '#exceptions/privacy/invalid_erase_confirmation_exception'
import InvalidRetentionChoiceException from '#exceptions/privacy/invalid_retention_choice_exception'
import ErasureNotFoundException from '#exceptions/privacy/erasure_not_found_exception'
import InvalidErasureRequestException from '#exceptions/privacy/invalid_erasure_request_exception'
import MemoryNotFoundException from '#exceptions/memory/memory_not_found_exception'
import ConversationNotFoundException from '#exceptions/conversations/conversation_not_found_exception'
import ReauthRequiredException from '#exceptions/account/reauth_required_exception'

export type { ErasureScope }

/**
 * Instance retention options (K046-Q1 answer A): the super-admin
 * (instance_admin) configures the list in instance settings; the
 * default list is `[30, 90, 365, null]` days with default choice 365.
 * Plans narrow it in the Cloud (R44) — core only ever reads the list.
 */
export const MESSAGE_RETENTION_OPTIONS: ReadonlyArray<number | null> = [30, 90, 365, null]
export const DEFAULT_MESSAGE_RETENTION_DAYS = 365
export const MESSAGE_RETENTION_SETTING_KEY = 'message_retention_options'

/**
 * Topic-brush semantic bound (K046): cosine at/above which a memory
 * counts as "about this topic" for the erasure preview. Well below
 * the 0.75 near-duplicate conflict bound — a topic is a subject, not
 * a paraphrase.
 */
export const TOPIC_SIMILARITY_THRESHOLD = 0.35

/** FGT-04: erased data is hard-deleted everywhere (backups included) within 30 days. */
export const PURGE_DEADLINE_DAYS = 30

/**
 * Temporary-conversation idle rule (K046/PRV-03, R8): no end
 * mechanism exists in K038 today, so the sweeper is the ONLY end —
 * it ends a temporary chat whose last activity (last message, else
 * creation) is idle past 24 hours by the DB clock (the SQL in
 * ConversationRepository.findAbandonedTemporary mirrors this window).
 */
export const TEMPORARY_IDLE_MS = 24 * 60 * 60 * 1000

/** Stale pending previews older than this are swept by the closer (R12). */
export const STALE_PENDING_DAYS = 7

export interface ErasureTargetInput {
  memoryId?: string | null
  conversationId?: string | null
  fileId?: string | null
  topicText?: string | null
}

export interface ErasurePreviewItem {
  kind: 'memory' | 'message' | 'conversation' | 'file' | 'task' | 'approval'
  id: string
  label: string
}

export interface ErasureCounts {
  memories: number
  messages: number
  conversations: number
  files: number
  secrets: number
  identities: number
  dedupeKeys: number
  preferences: number
  tasks: number
  approvals: number
  imports: number
  profiles: number
  /** K062: linked accounts erased with everything (secrets chunk covers tokens). */
  connections?: number
}

export interface ErasurePreview {
  scope: ErasureScope
  items: ErasurePreviewItem[]
  counts: ErasureCounts
  /** FGT-07: the set includes externally-acted records (tasks/approvals). */
  externalActionsNote: boolean
  /** Typed honest state when the vault table does not exist yet (K049). */
  unavailable: 'vault_unavailable' | null
}

export interface ErasurePreviewWithRequest extends ErasurePreview {
  deletionRequestId: string | null
}

export interface ErasureResult {
  deletionRequestId: string
  scope: ErasureScope
  counts: ErasureCounts
  alreadyApplied: boolean
}

interface ResolvedSet {
  memoryIds: string[]
  messageIds: string[]
  conversationIds: string[]
  fileIds: string[]
  preview: ErasurePreview
}

const ZERO_COUNTS: ErasureCounts = {
  memories: 0,
  messages: 0,
  conversations: 0,
  files: 0,
  secrets: 0,
  identities: 0,
  dedupeKeys: 0,
  preferences: 0,
  tasks: 0,
  approvals: 0,
  imports: 0,
  profiles: 0,
}

/** Parse a Telegram forget-confirm callback (`forget_confirm:yes:<id>`). */
export function parseForgetConfirmCallbackData(
  callbackData: string | undefined | null
): { decision: 'yes' | 'no'; requestId: string } | null {
  if (!callbackData) {
    return null
  }
  const match =
    /^forget_confirm:(yes|no):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
      callbackData
    )
  if (!match) {
    return null
  }
  return { decision: match[1].toLowerCase() as 'yes' | 'no', requestId: match[2] }
}

function messageLabel(content: string | null, role: string): string {
  const trimmed = (content ?? '').trim()
  return trimmed ? trimmed.slice(0, 80) : role
}

/**
 * Scoped forgetting/erasure (P010 FGT-01..07, K046): preview resolves
 * the exact affected set — target rows plus everything derived from
 * them (FGT-05: memories sourced from erased messages, embeddings via
 * FK cascade in the same transaction, VEC-06) — without deleting.
 * Single-item erasure executes immediately (FGT-03); topic /
 * conversation / everything store a `pending` deletion_requests row
 * (ids only) and execute exactly that set on confirm. Every executed
 * erasure writes ONE content-free activity line (scope + counts,
 * FGT-06) and stamps `purge_before = applied_at + 30d` (FGT-04).
 *
 * Everything scope is data erasure, NOT account closure (K023 owns
 * that): it wipes memories, messages/conversations, dedupe keys,
 * channel identities, secret values, vault files (probe-gated), and
 * resets preferences — while the user row, auth credentials,
 * activity_logs, and deletion_requests proof rows survive by design.
 */
@inject()
export default class ErasureService {
  constructor(
    private deletionRequests: DeletionRequestRepository,
    private memories: MemoryService,
    private recall: MemoryRecallService,
    private imports: MemoryImportService,
    private personalization: PersonalizationService,
    private conversations: ConversationService,
    private channelLinks: OutboundDeliveryService,
    private secrets: UserSecretService,
    private approvals: ApprovalService,
    private theme: ThemeService,
    private vaultKeys: VaultKeyService,
    private activity: ActivityService,
    private reauth: ReauthService,
    private recipients: UserRecipientService,
    private instanceSettings: InstanceSettingStoreService,
    private goalService: GoalService,
    private assistantIdeas: AssistantIdeasService,
    private notifications: NotificationService,
    private reminders: ReminderService,
    private monitors: MonitorService,
    private feeds: FeedService,
    private connections: ConnectionService,
    private spaces: SpaceService,
    private resourcePolicy: ResourcePolicy
  ) {}

  /**
   * The instance retention options (K046-Q1 A): the super-admin
   * configured list from `message_retention_options`, validated to
   * positive integers or null, falling back to the default list.
   */
  async retentionOptions(): Promise<Array<number | null>> {
    const settings = await this.retentionSettings()
    return settings.options
  }

  /**
   * Options + effective default (K047-R3): the configured
   * `defaultDays` when it is one of the options, otherwise the
   * first option — never a fabricated value. Accounts without a
   * stored pick are governed by this default.
   */
  async retentionSettings(): Promise<{
    options: Array<number | null>
    defaultDays: number | null
  }> {
    const row = await this.instanceSettings.read(MESSAGE_RETENTION_SETTING_KEY)
    const configured = row?.value.options
    let options: Array<number | null> = [...MESSAGE_RETENTION_OPTIONS]
    if (Array.isArray(configured) && configured.length > 0) {
      const valid = configured.filter(
        (option): option is number | null =>
          option === null || (typeof option === 'number' && Number.isInteger(option) && option > 0)
      )
      if (valid.length > 0) {
        options = valid
      }
    }
    if (!row) {
      return { options, defaultDays: DEFAULT_MESSAGE_RETENTION_DAYS }
    }
    const rawDefault = row?.value.defaultDays
    const defaultDays =
      typeof rawDefault === 'number' && Number.isInteger(rawDefault) && options.includes(rawDefault)
        ? rawDefault
        : (options[0] ?? null)
    return { options, defaultDays }
  }

  /**
   * K150 (EXT-14): the actor's retention cap — the policy value is
   * an upper bound on whatever retention the instance offers, so
   * `null` (forever) and choices above the cap are refused.
   */
  private async retentionCapFor(actor: Actor): Promise<number | null> {
    const policy = await this.resourcePolicy.forActor(actor)
    return policy.maxRetentionDays
  }

  /** PRV-07: only one of the instance's options, `null` (forever) included. */
  async chooseRetention(actor: Actor, days: number | null, locale: string): Promise<void> {
    const options = await this.retentionOptions()
    if (!options.includes(days)) {
      throw new InvalidRetentionChoiceException(
        i18nManager.locale(locale).t('settings.privacy.retention.invalidChoice')
      )
    }
    const cap = await this.retentionCapFor(actor)
    if (cap !== null && (days === null || days > cap)) {
      throw new InvalidRetentionChoiceException(
        i18nManager.locale(locale).t('settings.privacy.retention.overLimit')
      )
    }
    await this.theme.setRetentionDays(actor, days)
  }

  /** Resolve the exact affected set WITHOUT deleting (FGT-03 preview). */
  async preview(
    userId: string,
    scope: ErasureScope,
    target: ErasureTargetInput = {},
    options: { reauthenticatedAtMs?: unknown } = {}
  ): Promise<ErasurePreview> {
    const resolved = await this.resolve(userId, scope, target, options)
    return resolved.preview
  }

  /**
   * Preview + store the pending proof row the confirm will execute
   * (topic/conversation/everything/file). File scope behind an absent
   * vault table returns the typed unavailable preview and NO row.
   */
  async createPendingPreview(
    userId: string,
    scope: ErasureScope,
    target: ErasureTargetInput = {},
    options: { reauthenticatedAtMs?: unknown } = {}
  ): Promise<ErasurePreviewWithRequest> {
    const resolved = await this.resolve(userId, scope, target, options)
    if (resolved.preview.unavailable) {
      return { ...resolved.preview, deletionRequestId: null }
    }
    const row = await this.deletionRequests.create({
      userId,
      scope,
      target: {
        memoryIds: resolved.memoryIds,
        messageIds: resolved.messageIds,
        conversationIds: resolved.conversationIds,
        fileIds: resolved.fileIds,
      },
      status: 'pending',
      appliedAt: null,
      purgeBefore: null,
    })
    return { ...resolved.preview, deletionRequestId: row.id }
  }

  /** Erasing everything needs the word typed in the user's language, and a confirmed identity. */
  async previewEverything(
    userId: string,
    confirmationWord: string,
    options: { locale: string; reauthenticatedAtMs: unknown }
  ): Promise<ErasurePreviewWithRequest> {
    const i18n = i18nManager.locale(options.locale)
    if (confirmationWord !== i18n.t('settings.privacy.erase.word')) {
      throw new InvalidEraseConfirmationException(i18n.t('settings.privacy.erase.invalidWord'))
    }
    this.reauth.assertFresh(options.reauthenticatedAtMs)
    return this.createPendingPreview(userId, 'everything', {}, options)
  }

  /** Rebuild the preview of a stored pending request (dashboard + card). */
  async getPreviewForRequest(userId: string, requestId: string): Promise<ErasurePreview> {
    const row = await this.deletionRequests.findForUser(userId, requestId)
    if (!row) {
      throw new ErasureNotFoundException()
    }
    return this.previewForStoredRow(userId, row.scope as ErasureScope, row.target ?? {})
  }

  /** Live card state for the K042 `forget_confirm` card resolution. */
  async getCardState(
    userId: string,
    requestId: string
  ): Promise<{
    status: string
    title: string
    items: Array<{ kind: string; label: string }>
    overflowCount: number
  } | null> {
    const row = await this.deletionRequests.findForUser(userId, requestId)
    if (!row) {
      return null
    }
    const locale = await this.localeFor(userId)
    const t = (key: string, params?: Record<string, unknown>) =>
      i18nManager.locale(locale).t(key, params)
    const scopeLabel = t(`privacy.scopes.${row.scope}`)
    if (row.status !== 'pending') {
      return { status: row.status, title: scopeLabel, items: [], overflowCount: 0 }
    }
    const preview = await this.previewForStoredRow(
      userId,
      row.scope as ErasureScope,
      row.target ?? {}
    )
    const title = t('privacy.card.summary', {
      scope: scopeLabel,
      memories: preview.counts.memories,
      messages: preview.counts.messages,
      conversations: preview.counts.conversations,
      files: preview.counts.files,
    })
    // R1: the card shows the EXACT previewed set (capped), not counts
    // alone — the full list lives on the preview page the card links to.
    return {
      status: row.status,
      title,
      items: preview.items.slice(0, 10).map((item) => ({ kind: item.kind, label: item.label })),
      overflowCount: Math.max(0, preview.items.length - 10),
    }
  }

  /**
   * Item-by-text candidates (R4): keyword hits plus scored semantic
   * hits at/above the topic bound, deduped in that order. The chat
   * tool erases immediately only when this resolves to exactly one.
   */
  async findItemCandidatesByText(
    userId: string,
    text: string
  ): Promise<Array<{ id: string; content: string }>> {
    const query = text.trim()
    if (!query || query.length > 500) {
      throw new InvalidErasureRequestException('contentMatch needs text.')
    }
    const keywordHits = await this.memories.listSaved(userId, { search: query })
    const scoredHits = await this.recall.recallScored(userId, query, { limit: 50 })
    const seen = new Set<string>()
    const candidates: Array<{ id: string; content: string }> = []
    for (const hit of keywordHits) {
      if (!seen.has(hit.id)) {
        seen.add(hit.id)
        candidates.push({ id: hit.id, content: hit.content })
      }
    }
    for (const hit of scoredHits) {
      if (hit.score >= TOPIC_SIMILARITY_THRESHOLD && !seen.has(hit.id)) {
        seen.add(hit.id)
        candidates.push({ id: hit.id, content: hit.content })
      }
    }
    return candidates
  }

  /**
   * Single-item erasure (FGT-03): preview and execution in one step,
   * still writing the applied proof row + content-free activity.
   */
  async eraseImmediate(
    actor: Actor,
    scope: ErasureScope,
    target: ErasureTargetInput = {},
    options: { reauthenticatedAtMs?: unknown } = {}
  ): Promise<ErasureResult & { unavailable: boolean }> {
    if (scope !== 'item' && scope !== 'file') {
      throw new InvalidErasureRequestException('Only single-item scopes erase immediately.')
    }
    const resolved = await this.resolve(actor.userId, scope, target, options)
    if (resolved.preview.unavailable) {
      return {
        deletionRequestId: '',
        scope,
        counts: resolved.preview.counts,
        alreadyApplied: false,
        unavailable: true,
      }
    }
    let fileAddresses: Array<{ id: string; storageKey: string; backendId: string | null }> = []
    const counts = resolved.preview.counts
    const result = await db.transaction(async (trx) => {
      const row = await this.deletionRequests.create(
        {
          userId: actor.userId,
          scope,
          target: {
            memoryIds: resolved.memoryIds,
            messageIds: resolved.messageIds,
            conversationIds: resolved.conversationIds,
            fileIds: resolved.fileIds,
          },
          status: 'applied',
          appliedAt: null,
          purgeBefore: null,
        },
        trx
      )
      // DB-clock stamps (SO-50/R2): applied_at/purge_before = now()/+30d.
      await this.deletionRequests.stampAppliedAt(actor.userId, row.id, trx)
      fileAddresses = await this.deleteResolvedInTransaction(actor.userId, resolved, trx)
      await this.appendActivity(actor, scope, counts, trx)
      return row
    })
    await this.deleteFileBytes(fileAddresses)
    this.logErasure(actor.userId, scope, counts)
    return {
      deletionRequestId: result.id,
      scope,
      counts,
      alreadyApplied: false,
      unavailable: false,
    }
  }

  /**
   * Execute a pending preview exactly as resolved (FGT-03 confirm).
   * Non-everything scopes run in ONE transaction (proof flip + row
   * deletes + embeddings cascade + activity). Everything runs chunked
   * per table, each chunk its own transaction, resumable because the
   * proof row flips to `applied` in the first chunk and re-confirming
   * an applied everything request re-runs the (idempotent) deletes
   * without writing a second activity line.
   */
  async confirmPending(
    actor: Actor,
    requestId: string,
    options: { reauthenticatedAtMs?: unknown } = {}
  ): Promise<ErasureResult> {
    const existing = await this.deletionRequests.findForUser(actor.userId, requestId)
    if (!existing) {
      throw new ErasureNotFoundException()
    }
    const scope = existing.scope as ErasureScope
    if (scope === 'everything') {
      this.reauth.assertFresh(options.reauthenticatedAtMs)
    }
    if (existing.status === 'purged') {
      throw new ErasureNotFoundException()
    }
    if (existing.status === 'applied' && scope !== 'everything') {
      const preview = await this.previewForStoredRow(actor.userId, scope, existing.target ?? {})
      return {
        deletionRequestId: existing.id,
        scope,
        counts: preview.counts,
        alreadyApplied: true,
      }
    }

    if (scope === 'everything') {
      return this.executeEverything(actor, existing.id, existing.status === 'applied')
    }

    let preview = await this.previewForStoredRow(actor.userId, scope, existing.target ?? {})
    let resolved = this.resolvedFromStored(existing.target ?? {}, preview)
    if (scope === 'conversation' && resolved.conversationIds[0]) {
      // R5: messages added after the preview (and their derived
      // memories) join the set at confirm time — union with stored ids.
      try {
        const fresh = await this.resolve(
          actor.userId,
          'conversation',
          { conversationId: resolved.conversationIds[0] },
          {}
        )
        const union = (a: string[], b: string[]) => [...new Set([...a, ...b])]
        resolved = {
          memoryIds: union(resolved.memoryIds, fresh.memoryIds),
          messageIds: union(resolved.messageIds, fresh.messageIds),
          conversationIds: resolved.conversationIds,
          fileIds: fresh.fileIds,
          preview: fresh.preview,
        }
        preview = fresh.preview
      } catch (error) {
        if (!(error instanceof ErasureNotFoundException)) {
          throw error
        }
      }
    }
    let fileAddresses: Array<{ id: string; storageKey: string; backendId: string | null }> = []
    await db.transaction(async (trx) => {
      const flipped = await this.deletionRequests.transitionToApplied(
        actor.userId,
        existing.id,
        trx
      )
      if (!flipped) {
        throw new ErasureNotFoundException()
      }
      if (scope === 'conversation') {
        // N2: the R5 union is persisted onto the proof target in the
        // same transaction (existing target keys preserved).
        await this.deletionRequests.mergeTargetIds(
          actor.userId,
          existing.id,
          {
            memoryIds: resolved.memoryIds,
            messageIds: resolved.messageIds,
            conversationIds: resolved.conversationIds,
            fileIds: resolved.fileIds,
          },
          trx
        )
      }
      fileAddresses = await this.deleteResolvedInTransaction(actor.userId, resolved, trx)
      await this.appendActivity(actor, scope, preview.counts, trx)
    })
    await this.deleteFileBytes(fileAddresses)
    this.logErasure(actor.userId, scope, preview.counts)
    return {
      deletionRequestId: existing.id,
      scope,
      counts: preview.counts,
      alreadyApplied: false,
    }
  }

  /**
   * Cancel a pending preview: nothing was erased, so the pending row
   * is deleted outright (no proof owed). Applied/purged rows report
   * their state instead of pretending a cancel happened.
   */
  async cancelPending(
    userId: string,
    requestId: string
  ): Promise<{ outcome: 'cancelled' | 'gone' | 'already_applied' }> {
    const existing = await this.deletionRequests.findForUser(userId, requestId)
    if (!existing) {
      return { outcome: 'gone' }
    }
    if (existing.status !== 'pending') {
      return { outcome: 'already_applied' }
    }
    await db.transaction(async (trx) => {
      await this.deletionRequests.deletePendingForUser(userId, requestId, trx)
    })
    return { outcome: 'cancelled' }
  }

  /**
   * Telegram inline-button press (`forget_confirm:yes/no:<id>`),
   * owner-scoped like K044 memory confirms: foreign ids answer the
   * localized "not available" text (existence hiding).
   */
  async handleChannelCallback(input: {
    userId: string
    callbackData: string | undefined | null
  }): Promise<{ text: string }> {
    const parsed = parseForgetConfirmCallbackData(input.callbackData)
    const locale = await this.localeFor(input.userId)
    const t = (key: string) => i18nManager.locale(locale).t(`privacy.callback.${key}`)
    if (!parsed) {
      return { text: t('gone') }
    }
    try {
      if (parsed.decision === 'no') {
        const result = await this.cancelPending(input.userId, parsed.requestId)
        return { text: result.outcome === 'cancelled' ? t('cancelled') : t('gone') }
      }
      await this.confirmPending({ userId: input.userId, via: 'channel' }, parsed.requestId)
      return { text: t('erased') }
    } catch (error) {
      if (error instanceof ReauthRequiredException) {
        return { text: t('reauthRequired') }
      }
      if (error instanceof ErasureNotFoundException) {
        return { text: t('gone') }
      }
      throw error
    }
  }

  /**
   * Retention purge (PRV-07, K046): per user with a finite retention
   * pick, messages past the DB-clock cutoff go (with their dedupe
   * keys, same transaction per chunk). Memories stay.
   */
  async purgePastRetention(): Promise<{ users: number; messages: number }> {
    // K047-R3: effective retention = stored pick ?? instance default.
    // `listRetentionSettings` only surfaces finite stored picks, so
    // every other account (unset, or stored null) falls back to the
    // configured default; a null default means keep forever.
    const { defaultDays } = await this.retentionSettings()
    const storedList = await this.theme.listRetentionSettings()
    const stored = new Map(storedList.map((setting) => [setting.userId, setting.retentionDays]))
    const userIds = await this.recipients.listAllUserIds()
    let messages = 0
    let users = 0
    for (const userId of userIds) {
      const storedDays = stored.get(userId) ?? defaultDays
      // K150 (EXT-14): the actor's cap bounds the purge cutoff too —
      // a stored forever/above-cap choice purges at the cap, never
      // looser; with no cap the instance behaviour is unchanged.
      const cap = await this.retentionCapFor({ userId, via: 'job' })
      const effective = tightestLimit(storedDays, cap)
      if (effective === null) {
        continue
      }
      users++
      messages += await this.conversations.purgeExpiredMessagesForUser(userId, effective)
    }
    return { users, messages }
  }

  /**
   * Temporary sweeper (PRV-03, K046): end temporary conversations idle
   * past {@link TEMPORARY_IDLE_MS}, purging contents + row.
   */
  async purgeAbandonedTemporary(): Promise<{ conversations: number; messages: number }> {
    // DB-clock cutoff in SQL (SO-50): idle past 24 hours.
    const abandoned = await this.conversations.listAbandonedTemporaryConversations()
    let messages = 0
    for (const row of abandoned) {
      try {
        messages += await this.conversations.purgeTemporaryConversation(row.userId, row.id)
      } catch (error) {
        if (!(error instanceof ConversationNotFoundException)) {
          throw error
        }
      }
    }
    return { conversations: abandoned.length, messages }
  }

  /**
   * Backup-expiry closer (FGT-04, K046): applied requests past
   * `purge_before` flip to `purged`. File bytes were deleted right
   * after the erasing transaction committed; any straggler object is
   * K049's reconciler territory (FS-14 backstop).
   */
  async closeExpiredDeletionRequests(): Promise<{ purged: number; sweptPending: number }> {
    const due = await this.deletionRequests.findAppliedDueForPurge(500)
    let purged = 0
    for (const row of due) {
      const flipped = await db.transaction(async (trx) =>
        this.deletionRequests.transitionToPurged(row.userId, row.id, trx)
      )
      if (flipped) {
        purged++
      }
    }
    // R12: stale pending previews (unconfirmed > STALE_PENDING_DAYS,
    // DB clock) are swept — nothing was erased behind them.
    const sweptPending = await db.transaction(async (trx) =>
      this.deletionRequests.deleteStalePending(STALE_PENDING_DAYS, trx)
    )
    return { purged, sweptPending }
  }

  // --- internals ---

  private async localeFor(userId: string): Promise<string> {
    const recipient = await this.recipients.findRecipientById(userId)
    return recipient?.locale ?? 'en'
  }

  private logErasure(userId: string, scope: ErasureScope, counts: ErasureCounts): void {
    // Content-free by construction (FGT-06): scope + counts only.
    logger.use('app').info({ userId, scope, counts }, 'Erasure applied')
  }

  private async appendActivity(
    actor: Actor,
    scope: ErasureScope,
    counts: ErasureCounts,
    trx: TransactionClientContract
  ): Promise<void> {
    await this.activity.append(
      actor,
      {
        action: 'privacy.erased',
        service: 'privacy',
        decisionSource: 'user',
        result: 'success',
        params: {
          scope,
          memories: counts.memories,
          messages: counts.messages,
          conversations: counts.conversations,
          files: counts.files,
          secrets: counts.secrets,
          identities: counts.identities,
          dedupeKeys: counts.dedupeKeys,
          tasks: counts.tasks,
          approvals: counts.approvals,
          imports: counts.imports,
          profiles: counts.profiles,
          connections: counts.connections ?? 0,
        },
      },
      trx
    )
  }

  private async deleteResolvedInTransaction(
    userId: string,
    resolved: ResolvedSet,
    trx: TransactionClientContract
  ): Promise<Array<{ id: string; storageKey: string; backendId: string | null }>> {
    await this.memories.deleteManyInTransaction(userId, resolved.memoryIds, trx)
    await this.conversations.deleteMessagesInTransaction(userId, resolved.messageIds, trx)
    await this.conversations.deleteConversationsInTransaction(userId, resolved.conversationIds, trx)
    return this.vaultKeys.deleteVaultFilesInTransaction(userId, resolved.fileIds, trx)
  }

  private async executeEverything(
    actor: Actor,
    requestId: string,
    alreadyApplied: boolean
  ): Promise<ErasureResult> {
    const userId = actor.userId
    // confirmPending already asserted the fresh window for this scope.
    const { preview } = await this.resolve(userId, 'everything', {}, { skipReauthGate: true })
    const counts = preview.counts

    if (!alreadyApplied) {
      await db.transaction(async (trx) => {
        const flipped = await this.deletionRequests.transitionToApplied(userId, requestId, trx)
        if (!flipped) {
          throw new ErasureNotFoundException()
        }
        await this.appendActivity(actor, 'everything', counts, trx)
      })
    }

    // Chunked per table: each chunk its own transaction, so a crash
    // mid-everything leaves a resumable applied row (re-confirm
    // re-runs these idempotent deletes, no second activity line).
    const allMemories = await this.memories.listAllForUser(userId)
    await db.transaction(async (trx) => {
      await this.memories.deleteManyInTransaction(
        userId,
        allMemories.map((memory) => memory.id),
        trx
      )
    })

    const allMessages = await this.conversations.listAllMessageIdsForUser(userId)
    await db.transaction(async (trx) => {
      await this.conversations.deleteMessagesInTransaction(
        userId,
        allMessages.map((message) => message.id),
        trx
      )
      await this.conversations.deleteAllDedupeKeysInTransaction(userId, trx)
    })

    const allConversations = await this.conversations.listConversations(userId)
    await db.transaction(async (trx) => {
      await this.conversations.deleteConversationsInTransaction(
        userId,
        allConversations.map((conversation) => conversation.id),
        trx
      )
    })

    await db.transaction(async (trx) => {
      await this.channelLinks.deleteAllIdentitiesInTransaction(userId, trx)
    })

    await db.transaction(async (trx) => {
      await this.secrets.deleteAllSecretsInTransaction(userId, trx)
    })

    await db.transaction(async (trx) => {
      await this.theme.resetPreferencesInTransaction(userId, trx)
    })

    await db.transaction(async (trx) => {
      await this.imports.deleteAllImportsInTransaction(userId, trx)
    })

    await db.transaction(async (trx) => {
      await this.personalization.deleteProfileInTransaction(userId, trx)
    })

    // K054-R5: assistant ideas, then goals. FK order: ideas point at
    // tasks/goals via started_task_id/started_goal_id (SET NULL), and
    // tasks point at goals via goal_id (SET NULL) — deleting the
    // referencing ideas first keeps the order explicit, and by here
    // the conversation chunk has already removed the tasks. Both
    // wipes must land BEFORE the vault-files chunk below, which
    // stamps the everything completion marker.
    await db.transaction(async (trx) => {
      await this.assistantIdeas.deleteAllForUserInTransaction(userId, trx)
      await this.goalService.deleteAllForUserInTransaction(userId, trx)
      await this.notifications.deleteAllForUserInTransaction(userId, trx)
      // K055: reminders are user-owned content — erased with
      // everything (their delayed jobs then skip on the missing row).
      await this.reminders.deleteAllForUserInTransaction(userId, trx)
      // K057: monitors (including any digest row) are user-owned
      // content — erased with everything; pending check jobs then
      // skip on the missing row.
      await this.monitors.deleteAllForUserInTransaction(userId, trx)
      // K058: the personal feed + its items are user-owned content —
      // erased with everything; pending refresh jobs then skip on
      // the missing row.
      await this.feeds.deleteAllForUserInTransaction(userId, trx)
      // K062: connections + their permission grants are user-owned
      // content — erased with everything (the secrets chunk above
      // already wiped the tokens; the SET NULL FKs detach the rest).
      await this.connections.deleteAllConnectionsInTransaction(userId, trx)
      // K069: the user's spaces (and their memberships, by cascade)
      // are erased with the account data (§7.2).
      await this.spaces.deleteAllForUserInTransaction(userId, trx)
    })

    const allFiles = await this.vaultKeys.listVaultFilesForUser(userId)
    let fileAddresses: Array<{ id: string; storageKey: string; backendId: string | null }> = []
    await db.transaction(async (trx) => {
      fileAddresses = await this.vaultKeys.deleteVaultFilesInTransaction(
        userId,
        allFiles.map((file) => file.id),
        trx
      )
      // R9: completion marker in the FINAL chunk (DB now) — the
      // expiry closer purges everything rows only with this marker.
      await this.deletionRequests.markEverythingCompleted(userId, requestId, trx)
    })
    await this.deleteFileBytes(fileAddresses)
    this.logErasure(userId, 'everything', counts)
    return {
      deletionRequestId: requestId,
      scope: 'everything',
      counts,
      alreadyApplied,
    }
  }

  private async deleteFileBytes(
    addresses: Array<{ id: string; storageKey: string; backendId: string | null }>
  ): Promise<void> {
    if (addresses.length === 0) {
      return
    }
    const store = this.vaultKeys.vaultFileBytesStore()
    for (const address of addresses) {
      try {
        await store.delete({ backendId: address.backendId, storageKey: address.storageKey })
      } catch {
        // Content-free log (ids only): K049's reconciler (FS-14)
        // sweeps any object whose post-commit delete failed.
        logger
          .use('app')
          .warn(
            { fileId: address.id, reason: 'vault_bytes_delete_failed' },
            'Vault file bytes could not be deleted after erasure; reconciler will sweep'
          )
      }
    }
  }

  private resolvedFromStored(
    target: Record<string, unknown>,
    preview: ErasurePreview
  ): ResolvedSet {
    const ids = (key: string): string[] =>
      Array.isArray(target[key])
        ? (target[key] as unknown[]).filter((v): v is string => typeof v === 'string')
        : []
    return {
      memoryIds: ids('memoryIds'),
      messageIds: ids('messageIds'),
      conversationIds: ids('conversationIds'),
      fileIds: ids('fileIds'),
      preview,
    }
  }

  private async previewForStoredRow(
    userId: string,
    scope: ErasureScope,
    target: Record<string, unknown>
  ): Promise<ErasurePreview> {
    const ids = (key: string): string[] =>
      Array.isArray(target[key])
        ? (target[key] as unknown[]).filter((v): v is string => typeof v === 'string')
        : []
    if (scope === 'everything') {
      // Gate already enforced when the pending row was created and at
      // confirm; rebuilding the preview for display must not re-assert.
      const resolved = await this.resolve(userId, 'everything', {}, { skipReauthGate: true })
      return resolved.preview
    }
    if (scope === 'conversation' && ids('conversationIds')[0]) {
      try {
        return await this.preview(userId, 'conversation', {
          conversationId: ids('conversationIds')[0],
        })
      } catch (error) {
        if (!(error instanceof ErasureNotFoundException)) {
          throw error
        }
      }
    }
    if (scope === 'file' && ids('fileIds')[0]) {
      try {
        return await this.preview(userId, 'file', { fileId: ids('fileIds')[0] })
      } catch (error) {
        if (!(error instanceof ErasureNotFoundException)) {
          throw error
        }
      }
    }
    const memoryIds = ids('memoryIds')
    const all = await this.memories.listAllForUser(userId)
    const byId = new Map(all.map((memory) => [memory.id, memory]))
    const items: ErasurePreviewItem[] = memoryIds.flatMap((id) => {
      const memory = byId.get(id)
      return memory ? [{ kind: 'memory' as const, id, label: memory.content }] : []
    })
    return {
      scope,
      items,
      counts: { ...ZERO_COUNTS, memories: items.length },
      externalActionsNote: false,
      unavailable: null,
    }
  }

  private async resolve(
    userId: string,
    scope: ErasureScope,
    target: ErasureTargetInput,
    options: { reauthenticatedAtMs?: unknown; skipReauthGate?: boolean }
  ): Promise<ResolvedSet> {
    if (!ERASURE_SCOPES.includes(scope)) {
      throw new InvalidErasureRequestException()
    }
    switch (scope) {
      case 'item':
        return this.resolveItem(userId, target)
      case 'topic':
        return this.resolveTopic(userId, target)
      case 'conversation':
        return this.resolveConversation(userId, target)
      case 'file':
        return this.resolveFile(userId, target)
      case 'everything':
        if (!options.skipReauthGate) {
          this.reauth.assertFresh(options.reauthenticatedAtMs)
        }
        return this.resolveEverything(userId)
    }
  }

  private async resolveItem(userId: string, target: ErasureTargetInput): Promise<ResolvedSet> {
    const memoryId = target.memoryId?.trim()
    if (!memoryId) {
      throw new InvalidErasureRequestException('Item scope needs a memoryId.')
    }
    let memory: MemoryResource
    try {
      memory = await this.memories.getForUser(userId, memoryId)
    } catch (error) {
      if (error instanceof MemoryNotFoundException) {
        throw new ErasureNotFoundException()
      }
      throw error
    }
    // Derived (FGT-05): sibling memories learned from the same source
    // message — preferences/facts built on the same fact.
    const siblings = memory.sourceMessageId
      ? await this.memories.findBySourceMessageIds(userId, [memory.sourceMessageId])
      : []
    const derived = siblings.filter((row) => row.id !== memory.id)
    const items: ErasurePreviewItem[] = [
      { kind: 'memory', id: memory.id, label: memory.content },
      ...derived.map((row) => ({ kind: 'memory' as const, id: row.id, label: row.content })),
    ]
    return {
      memoryIds: items.map((item) => item.id),
      messageIds: [],
      conversationIds: [],
      fileIds: [],
      preview: {
        scope: 'item',
        items,
        counts: { ...ZERO_COUNTS, memories: items.length },
        externalActionsNote: false,
        unavailable: null,
      },
    }
  }

  private async resolveTopic(userId: string, target: ErasureTargetInput): Promise<ResolvedSet> {
    const topic = target.topicText?.trim()
    if (!topic || topic.length > 500) {
      throw new InvalidErasureRequestException('Topic scope needs a topicText.')
    }
    // The topic brush = keyword hits ∪ scored semantic hits at/above
    // a topic-similarity bound. The plain recall merge is unthresholded
    // top-k (right for prompt context, wrong for an exact erasure
    // set), so the semantic half goes through recallScored instead;
    // the user still confirms this exact list before anything erases.
    const keywordHits = await this.memories.listSaved(userId, { search: topic })
    const scoredHits = await this.recall.recallScored(userId, topic, { limit: 50 })
    const seen = new Set<string>()
    const items: ErasurePreviewItem[] = []
    for (const hit of keywordHits) {
      if (!seen.has(hit.id)) {
        seen.add(hit.id)
        items.push({ kind: 'memory', id: hit.id, label: hit.content })
      }
    }
    for (const hit of scoredHits) {
      if (hit.score >= TOPIC_SIMILARITY_THRESHOLD && !seen.has(hit.id)) {
        seen.add(hit.id)
        items.push({ kind: 'memory', id: hit.id, label: hit.content })
      }
    }
    // Pending sensitive saves never enter recall; a substring match
    // still lists them so a topic forget cannot leave a pending twin.
    const all = await this.memories.listAllForUser(userId)
    const needle = topic.toLowerCase()
    for (const memory of all) {
      if (
        memory.confirmedAt === null &&
        !seen.has(memory.id) &&
        memory.content.toLowerCase().includes(needle)
      ) {
        items.push({ kind: 'memory', id: memory.id, label: memory.content })
        seen.add(memory.id)
      }
    }
    return {
      memoryIds: items.map((item) => item.id),
      messageIds: [],
      conversationIds: [],
      fileIds: [],
      preview: {
        scope: 'topic',
        items,
        counts: { ...ZERO_COUNTS, memories: items.length },
        externalActionsNote: false,
        unavailable: null,
      },
    }
  }

  private async resolveConversation(
    userId: string,
    target: ErasureTargetInput
  ): Promise<ResolvedSet> {
    const conversationId = target.conversationId?.trim()
    if (!conversationId) {
      throw new InvalidErasureRequestException('Conversation scope needs a conversationId.')
    }
    let messages: Array<{ id: string; role: string; content: string | null; createdAt: string }>
    try {
      messages = await this.conversations.listConversationMessages(userId, conversationId)
    } catch (error) {
      if (error instanceof ConversationNotFoundException) {
        throw new ErasureNotFoundException()
      }
      throw error
    }
    const derived = await this.memories.findBySourceMessageIds(
      userId,
      messages.map((message) => message.id)
    )
    const conversations = await this.conversations.listConversations(userId)
    const own = conversations.find((row) => row.id === conversationId)
    const items: ErasurePreviewItem[] = [
      {
        kind: 'conversation',
        id: conversationId,
        label: own?.title?.trim() ? own.title : (own?.kind ?? 'conversation'),
      },
      ...messages.map((message) => ({
        kind: 'message' as const,
        id: message.id,
        label: messageLabel(message.content, message.role),
      })),
      ...derived.map((row) => ({ kind: 'memory' as const, id: row.id, label: row.content })),
    ]
    const tasks = await this.conversations.listTasksForConversations(userId, [conversationId])
    const taskIds = tasks.map((task) => task.id)
    const approvalRows = await this.approvals.listApprovalsForTasks(userId, taskIds)
    items.push(
      ...tasks.map((task) => ({
        kind: 'task' as const,
        id: task.id,
        label: task.title?.trim() ? task.title : task.id,
      })),
      ...approvalRows.map((approval) => ({
        kind: 'approval' as const,
        id: approval.id,
        label: approval.actionType,
      }))
    )
    return {
      memoryIds: derived.map((row) => row.id),
      messageIds: messages.map((message) => message.id),
      conversationIds: [conversationId],
      fileIds: [],
      preview: {
        scope: 'conversation',
        items,
        counts: {
          ...ZERO_COUNTS,
          memories: derived.length,
          messages: messages.length,
          conversations: 1,
          tasks: tasks.length,
          approvals: approvalRows.length,
        },
        externalActionsNote: tasks.length > 0 || approvalRows.length > 0,
        unavailable: null,
      },
    }
  }

  private async resolveFile(userId: string, target: ErasureTargetInput): Promise<ResolvedSet> {
    const fileId = target.fileId?.trim()
    if (!fileId) {
      throw new InvalidErasureRequestException('File scope needs a fileId.')
    }
    if (!(await this.vaultKeys.vaultFilesAvailable())) {
      return {
        memoryIds: [],
        messageIds: [],
        conversationIds: [],
        fileIds: [],
        preview: {
          scope: 'file',
          items: [],
          counts: { ...ZERO_COUNTS },
          externalActionsNote: false,
          unavailable: 'vault_unavailable',
        },
      }
    }
    const file = await this.vaultKeys.findVaultFileForUser(userId, fileId)
    if (!file) {
      throw new ErasureNotFoundException()
    }
    return {
      memoryIds: [],
      messageIds: [],
      conversationIds: [],
      fileIds: [file.id],
      preview: {
        scope: 'file',
        items: [{ kind: 'file', id: file.id, label: file.storageKey }],
        counts: { ...ZERO_COUNTS, files: 1 },
        externalActionsNote: false,
        unavailable: null,
      },
    }
  }

  private async resolveEverything(userId: string): Promise<ResolvedSet> {
    const [
      memories,
      conversations,
      messages,
      files,
      secrets,
      identities,
      dedupeKeys,
      hasPrefs,
      connections,
    ] = await Promise.all([
      this.memories.listAllForUser(userId),
      this.conversations.listConversations(userId),
      this.conversations.listAllMessageIdsForUser(userId),
      this.vaultKeys.listVaultFilesForUser(userId),
      this.secrets.countSecretsForUser(userId),
      this.channelLinks.countIdentitiesForUser(userId),
      this.conversations.countDedupeKeysForUser(userId),
      this.theme.hasUserPreferences(userId),
      this.connections.countConnectionsForUser(userId),
    ])
    const items: ErasurePreviewItem[] = [
      ...conversations.map((row) => ({
        kind: 'conversation' as const,
        id: row.id,
        label: row.title?.trim() ? row.title : row.kind,
      })),
      ...memories.map((row) => ({ kind: 'memory' as const, id: row.id, label: row.content })),
      ...files.map((row) => ({ kind: 'file' as const, id: row.id, label: row.storageKey })),
    ]
    const [allTasks, allApprovals, imports, hasProfile] = await Promise.all([
      this.conversations.listAllTasksForUser(userId),
      this.approvals.listApprovalsForUser(userId),
      this.imports.countImportsForUser(userId),
      this.personalization.hasProfile(userId),
    ])
    items.push(
      ...allTasks.map((task) => ({
        kind: 'task' as const,
        id: task.id,
        label: task.title?.trim() ? task.title : task.id,
      })),
      ...allApprovals.map((approval) => ({
        kind: 'approval' as const,
        id: approval.id,
        label: approval.actionType,
      }))
    )
    return {
      memoryIds: memories.map((row) => row.id),
      messageIds: messages.map((row) => row.id),
      conversationIds: conversations.map((row) => row.id),
      fileIds: files.map((row) => row.id),
      preview: {
        scope: 'everything',
        items,
        counts: {
          memories: memories.length,
          messages: messages.length,
          conversations: conversations.length,
          files: files.length,
          secrets,
          identities,
          dedupeKeys,
          preferences: hasPrefs ? 1 : 0,
          tasks: allTasks.length,
          approvals: allApprovals.length,
          imports,
          profiles: hasProfile ? 1 : 0,
          connections,
        },
        externalActionsNote: allTasks.length > 0 || allApprovals.length > 0,
        unavailable: null,
      },
    }
  }
}
