import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import DeletionRequestRepository from '#repositories/privacy/deletion_request_repository'
import ActivityService from '#services/activity/activity_service'
import AuthTokenService from '#services/account/auth_token_service'
import DeviceService from '#services/account/device_service'
import UserRecipientService from '#services/account/user_recipient_service'
import ApprovalService from '#services/approvals/approval_service'
import ThemeService from '#services/appearance/theme_service'
import ChannelLinkService from '#services/channels/channel_link_service'
import ConversationService from '#services/conversations/conversation_service'
import MemoryImportService from '#services/memory/memory_import_service'
import MemoryService from '#services/memory/memory_service'
import AssistantDocumentService from '#services/personalization/assistant_document_service'
import PersonalizationService from '#services/personalization/personalization_service'
import OutboxService from '#services/queue/outbox_service'
import UserSecretService from '#services/secrets/user_secret_service'
import VaultService from '#services/vault/vault_service'
import RetentionOptionsSettingsService from '#services/settings/retention_options_settings_service'
import type { Actor } from '#services/actor'
import InvalidAuthTokenException from '#exceptions/account/invalid_auth_token_exception'
import DataExportNotFoundException from '#exceptions/privacy/data_export_not_found_exception'
import DataExportUnavailableException from '#exceptions/privacy/data_export_unavailable_exception'

/** Job name registered by `app/jobs/privacy/data_export_job.ts`. */
export const DATA_EXPORT_JOB_NAME = 'privacy.dataExport'

/** K047/PRV-05: the archive link lives for one hour, single download. */
export const DATA_EXPORT_TOKEN_TTL_MINUTES = 60
/** K047-R8: a pending export older than this with no archive re-enqueues on request. */
export const EXPORT_HEAL_AFTER_MS = 120_000

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  )
}
const DATA_EXPORT_PURPOSE = 'data_export' as const

export type DataExportState = 'idle' | 'pending' | 'ready'

export interface DataExportStatus {
  state: DataExportState
  requestedAt: string | null
}

/**
 * Account data export (P011 PRV-05, K047): one active export per
 * user, built by the background worker into a JSON archive under
 * `storage/exports/<sha256(token)>.json`, downloaded once through a
 * single-use `auth_tokens` row (purpose `data_export`, 1h) and then
 * deleted. The archive carries the user's own data as stored —
 * profile (never the password), preferences, memories and imports
 * with candidates, conversations/messages, tasks/steps, approvals
 * with payloads, standing approvals, linked channels, devices,
 * activity rows, deletion-request proof rows — plus METADATA ONLY
 * for user secrets (no values, ciphertext or nonce) and vault files
 * (no bytes; VLT-24 download-all is the bytes path, K049).
 */
@inject()
export default class DataExportService {
  constructor(
    private authTokens: AuthTokenService,
    private outbox: OutboxService,
    private activity: ActivityService,
    private recipients: UserRecipientService,
    private theme: ThemeService,
    private personalization: PersonalizationService,
    private memories: MemoryService,
    private memoryImports: MemoryImportService,
    private conversations: ConversationService,
    private approvals: ApprovalService,
    private secrets: UserSecretService,
    private channelLinks: ChannelLinkService,
    private devices: DeviceService,
    private vault: VaultService,
    private deletionRequests: DeletionRequestRepository,
    private retentionOptionsSettings: RetentionOptionsSettingsService,
    private assistantDocuments: AssistantDocumentService
  ) {}

  /**
   * Request half (DAC-22): issues the single-use token and enqueues
   * the build in the same transaction. One active export at a time:
   * an unconsumed, unexpired token already exists → its state is
   * returned and no second job is queued.
   */
  async requestExport(actor: Actor): Promise<DataExportStatus> {
    // K047-R2: when the instance disables export, new requests are
    // refused. Already-issued tokens stay downloadable — disabling
    // gates issuance only, never an in-flight archive.
    if (!(await this.retentionOptionsSettings.getDataExportEnabled())) {
      throw new DataExportUnavailableException(
        'Data export is not available on this instance right now.'
      )
    }
    const active = await this.authTokens.findActiveForUser(actor.userId, DATA_EXPORT_PURPOSE)
    if (active) {
      const status = await this.statusForRow(actor.userId, active.expiresAt)
      // K047-R8 self-heal: an active token whose build never landed
      // (job failure) re-enqueues once it is older than the heal
      // grace — concurrent fresh requests never double-enqueue.
      if (status.state === 'pending' && this.isHealDue(active.expiresAt)) {
        await db.transaction(async (trx) => {
          await this.outbox.add(
            actor.userId,
            DATA_EXPORT_JOB_NAME,
            { userId: actor.userId, archiveKey: archiveKeyForHash(active.tokenHash) },
            trx
          )
        })
      }
      return status
    }
    try {
      // K047-R8/R9: token, outbox row and activity commit together;
      // the one-active partial unique index makes a concurrent
      // loser violate here, and it falls back to the winner's state.
      let issuedExpiresAt: DateTime | null = null
      await db.transaction(async (trx) => {
        const issued = await this.authTokens.issue(
          {
            userId: actor.userId,
            purpose: DATA_EXPORT_PURPOSE,
            ttlMinutes: DATA_EXPORT_TOKEN_TTL_MINUTES,
            invalidatePrevious: false,
          },
          trx
        )
        issuedExpiresAt = issued.expiresAt
        await this.outbox.add(
          actor.userId,
          DATA_EXPORT_JOB_NAME,
          { userId: actor.userId, archiveKey: archiveKeyForToken(issued.rawToken) },
          trx
        )
        await this.activity.append(
          actor,
          {
            action: 'privacy.data_export_requested',
            decisionSource: 'user',
            result: 'success',
            service: 'privacy',
            params: {},
          },
          trx
        )
      })
      return {
        state: 'pending',
        requestedAt: (issuedExpiresAt as DateTime | null)!
          .minus({
            minutes: DATA_EXPORT_TOKEN_TTL_MINUTES,
          })
          .toISO(),
      }
    } catch (error) {
      if (isUniqueViolation(error)) {
        const winner = await this.authTokens.findActiveForUser(actor.userId, DATA_EXPORT_PURPOSE)
        if (winner) {
          return this.statusForRow(actor.userId, winner.expiresAt)
        }
      }
      throw error
    }
  }

  /** K047-R8: a pending build older than the grace window is re-enqueued. */
  private isHealDue(expiresAt: DateTime): boolean {
    const requestedAtMs = expiresAt.minus({ minutes: DATA_EXPORT_TOKEN_TTL_MINUTES }).toMillis()
    return Date.now() - requestedAtMs > EXPORT_HEAL_AFTER_MS
  }

  /** Current export state for the settings section (no side effects). */
  async exportStatus(actor: Actor): Promise<DataExportStatus> {
    const active = await this.authTokens.findActiveForUser(actor.userId, DATA_EXPORT_PURPOSE)
    if (!active) {
      return { state: 'idle', requestedAt: null }
    }
    return this.statusForRow(actor.userId, active.expiresAt)
  }

  private async statusForRow(userId: string, expiresAt: DateTime): Promise<DataExportStatus> {
    const requestedAt = expiresAt.minus({ minutes: DATA_EXPORT_TOKEN_TTL_MINUTES }).toISO()
    const active = await this.authTokens.findActiveForUser(userId, DATA_EXPORT_PURPOSE)
    if (!active) {
      return { state: 'idle', requestedAt: null }
    }
    try {
      await stat(join(exportsDir(), `${archiveKeyForHash(active.tokenHash)}.json`))
      return { state: 'ready', requestedAt }
    } catch {
      return { state: 'pending', requestedAt }
    }
  }

  /**
   * Token-scoped status (vault download-all shape): a foreign or
   * unknown token reads as expired, never as another user's state.
   */
  async downloadStatus(actor: Actor, rawToken: string): Promise<'pending' | 'ready' | 'expired'> {
    if (!(await this.authTokens.peekValid(rawToken, DATA_EXPORT_PURPOSE, actor.userId))) {
      return 'expired'
    }
    try {
      await stat(join(exportsDir(), `${archiveKeyForToken(rawToken)}.json`))
      return 'ready'
    } catch {
      return 'pending'
    }
  }

  /**
   * Consume half by raw token: burns the token (single-use), then
   * hands the archive path to the caller, who deletes the temp file
   * once the stream finishes. Unknown/foreign/expired → 404.
   */
  async consumeDownload(
    actor: Actor,
    rawToken: string
  ): Promise<{ path: string; archiveKey: string }> {
    const archiveKey = archiveKeyForToken(rawToken)
    const path = join(exportsDir(), `${archiveKey}.json`)
    if (!(await this.authTokens.peekValid(rawToken, DATA_EXPORT_PURPOSE, actor.userId))) {
      throw new DataExportNotFoundException()
    }
    try {
      await this.authTokens.consume(rawToken, DATA_EXPORT_PURPOSE)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        throw new DataExportNotFoundException()
      }
      throw error
    }
    try {
      await stat(path)
    } catch {
      throw new DataExportNotFoundException()
    }
    await this.recordDownloaded(actor)
    return { path, archiveKey }
  }

  /**
   * Session-scoped consume (the settings-section download): resolves
   * the caller's active token row server-side and burns it by hash —
   * the raw token never round-trips through the client. No active
   * token (or the file is not built yet) → 404.
   */
  async consumeActiveDownload(actor: Actor): Promise<{ path: string; archiveKey: string }> {
    const active = await this.authTokens.findActiveForUser(actor.userId, DATA_EXPORT_PURPOSE)
    if (!active) {
      throw new DataExportNotFoundException()
    }
    const archiveKey = archiveKeyForHash(active.tokenHash)
    const path = join(exportsDir(), `${archiveKey}.json`)
    try {
      await stat(path)
    } catch {
      throw new DataExportNotFoundException()
    }
    try {
      await this.authTokens.consumeByHash(active.tokenHash, DATA_EXPORT_PURPOSE)
    } catch (error) {
      if (error instanceof InvalidAuthTokenException) {
        throw new DataExportNotFoundException()
      }
      throw error
    }
    await this.recordDownloaded(actor)
    return { path, archiveKey }
  }

  private async recordDownloaded(actor: Actor): Promise<void> {
    await db
      .transaction(async (trx) => {
        await this.activity.append(
          actor,
          {
            action: 'privacy.data_export_downloaded',
            decisionSource: 'user',
            result: 'success',
            service: 'privacy',
            params: {},
          },
          trx
        )
      })
      .catch(() => undefined)
  }

  deleteArchiveFile(archiveKey: string): Promise<void> {
    return unlink(join(exportsDir(), `${archiveKey}.json`)).catch(() => undefined)
  }

  /**
   * Temp sweep (K047-R6): export archives (and `.tmp-` partials)
   * older than the 1h token TTL are deleted. Runs hourly on its
   * own schedule (`privacy.sweepExports`, `start/queue.ts`) and
   * again from the daily vault orphan reconciler slot.
   */
  async sweepExpiredExports(): Promise<number> {
    let names: string[]
    try {
      names = await readdir(exportsDir())
    } catch {
      return 0
    }
    const cutoff = Date.now() - DATA_EXPORT_TOKEN_TTL_MINUTES * 60 * 1000
    let swept = 0
    for (const name of names) {
      // K047-R6: finished archives and `.json.tmp-*` partials alike.
      if (!name.endsWith('.json') && !name.includes('.json.tmp-')) {
        continue
      }
      const path = join(exportsDir(), name)
      try {
        const info = await stat(path)
        if (info.mtimeMs < cutoff) {
          await unlink(path)
          swept++
        }
      } catch {
        // Raced with a consume cleanup — fine.
      }
    }
    return swept
  }

  /**
   * Build half (`privacy.dataExport`, worker only): streams the JSON
   * archive section by section to a temp file, then renames it into
   * place. Sections are read through each owning module's service
   * (ARC-31); secrets and vault files ride as metadata only.
   */
  async buildExport(userId: string, archiveKey: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    const dir = exportsDir()
    await mkdir(dir, { recursive: true })
    const tempPath = join(dir, `${archiveKey}.json.tmp-${crypto.randomUUID()}`)
    const finalPath = join(dir, `${archiveKey}.json`)
    const stream = createWriteStream(tempPath)
    const write = async (chunk: string) => {
      if (!stream.write(chunk)) {
        await once(stream, 'drain')
      }
    }
    try {
      await write('{\n')
      await write(`"exportedAt": ${JSON.stringify(DateTime.now().toISO())},\n`)
      await write(
        `"note": ${JSON.stringify(
          'Vault files are listed by metadata only (name, size, mime type, dates) — file bytes are not included; use the vault download-all for the files themselves. User secrets are listed by metadata only — values are never exported.'
        )},\n`
      )
      await write('"sections": {')

      const profile = await this.recipients.findRecipientById(userId)
      const assistantProfile = await this.personalization.getOrProvisionProfile(userId)
      const [{ documents }, soulVersions, styleVersions] = await Promise.all([
        this.assistantDocuments.list(userId),
        this.assistantDocuments.listVersions(userId, 'soul'),
        this.assistantDocuments.listVersions(userId, 'style'),
      ])
      counts.profile = profile ? 1 : 0
      await write(
        `"profile": ${JSON.stringify({
          profile,
          assistant: {
            assistantName: assistantProfile.assistantName,
            personalityPresetId: assistantProfile.personalityPresetId,
            stylePresetId: assistantProfile.stylePresetId,
            customDescription: assistantProfile.customDescription,
            avatarPreset: assistantProfile.avatarPreset,
            avatarFileId: assistantProfile.avatarFileId,
            voice: assistantProfile.voice,
            documents,
            documentVersions: { soul: soulVersions, style: styleVersions },
          },
        })}`
      )

      const preferences = await this.theme.getPreferencesSnapshot(userId)
      counts.preferences = Object.keys(preferences).length > 0 ? 1 : 0
      await write(`,\n"preferences": ${JSON.stringify(preferences)}`)

      const memories = await this.memories.listAllForUser(userId)
      counts.memories = memories.length
      await write(`,\n"memories": ${JSON.stringify(memories)}`)

      const memoryImports = await this.memoryImports.listImportsForUser(userId)
      counts.memoryImports = memoryImports.length
      await write(`,\n"memoryImports": ${JSON.stringify(memoryImports)}`)

      // K047-R10: conversations stream one at a time; messages are
      // keyset-chunked (100/page) and written incrementally, so the
      // archive is never materialized whole in memory.
      const conversations = await this.conversations.listExportConversations(userId)
      counts.conversations = conversations.length
      counts.messages = 0
      await write(',\n"conversations": [')
      let firstConversation = true
      for (const conversation of conversations) {
        if (!firstConversation) {
          await write(',')
        }
        firstConversation = false
        await write(
          `{"id":${JSON.stringify(conversation.id)},"kind":${JSON.stringify(conversation.kind)},"title":${JSON.stringify(conversation.title)},"channelIdentityId":${JSON.stringify(conversation.channelIdentityId)},"createdAt":${JSON.stringify(conversation.createdAt)},"lastMessageAt":${JSON.stringify(conversation.lastMessageAt)},"messages":[`
        )
        // Structural twin of the conversations module's message cursor.
        let cursor: { createdAt: DateTime; id: string } | null = null
        let firstMessage = true
        for (;;) {
          const chunk = await this.conversations.listExportMessagesChunk(
            userId,
            conversation.id,
            cursor,
            100
          )
          for (const message of chunk.messages) {
            if (!firstMessage) {
              await write(',')
            }
            firstMessage = false
            counts.messages++
            await write(JSON.stringify(message))
          }
          if (chunk.messages.length < 100 || !chunk.nextCursor) {
            break
          }
          cursor = chunk.nextCursor
        }
        await write(']}')
      }
      await write(']')

      const tasks = await this.conversations.listExportTasks(userId)
      counts.tasks = tasks.length
      counts.taskSteps = 0
      await write(',\n"tasks": [')
      let firstTask = true
      for (const task of tasks) {
        if (!firstTask) {
          await write(',')
        }
        firstTask = false
        await write(
          `{"id":${JSON.stringify(task.id)},"conversationId":${JSON.stringify(task.conversationId)},"goalId":${JSON.stringify(task.goalId)},"title":${JSON.stringify(task.title)},"status":${JSON.stringify(task.status)},"plan":${JSON.stringify(task.plan)},"pausedReason":${JSON.stringify(task.pausedReason)},"unitsSpent":${JSON.stringify(task.unitsSpent)},"startedAt":${JSON.stringify(task.startedAt)},"finishedAt":${JSON.stringify(task.finishedAt)},"createdAt":${JSON.stringify(task.createdAt)},"updatedAt":${JSON.stringify(task.updatedAt)},"steps":[`
        )
        let offset = 0
        let firstStep = true
        for (;;) {
          const steps = await this.conversations.listExportStepsChunk(userId, task.id, offset, 200)
          for (const step of steps) {
            if (!firstStep) {
              await write(',')
            }
            firstStep = false
            counts.taskSteps++
            await write(JSON.stringify(step))
          }
          if (steps.length < 200) {
            break
          }
          offset += steps.length
        }
        await write(']}')
      }
      await write(']')

      const approvals = await this.approvals.listApprovalsForUserExport(userId)
      counts.approvals = approvals.length
      await write(`,\n"approvals": ${JSON.stringify(approvals)}`)

      const standingApprovals = await this.approvals.listStandingApprovals(userId)
      counts.standingApprovals = standingApprovals.length
      await write(
        `,\n"standingApprovals": ${JSON.stringify(
          standingApprovals.map((row) => ({
            id: row.id,
            actionType: row.actionType,
            counterparty: row.counterparty,
            amountCapMinor: row.amountCapMinor,
            currency: row.currency,
            constraints: row.constraints,
            expiresAt: row.expiresAt?.toISO() ?? null,
            revokedAt: row.revokedAt?.toISO() ?? null,
            createdAt: row.createdAt?.toISO() ?? null,
            updatedAt: row.updatedAt?.toISO() ?? null,
          }))
        )}`
      )

      const secretRows = await this.secrets.listMetadata({ userId, via: 'dashboard' })
      counts.userSecretsMetadata = secretRows.length
      await write(
        `,\n"userSecrets": ${JSON.stringify(
          secretRows.map((row) => ({
            id: row.id,
            label: row.label,
            kind: row.kind,
            allowedHost: row.allowedHost,
            aiProviderId: row.aiProviderId,
            connectionId: row.connectionId,
            expiresAt: row.expiresAt?.toISO() ?? null,
            createdAt: row.createdAt?.toISO() ?? null,
            rotatedAt: row.rotatedAt?.toISO() ?? null,
            updatedAt: row.updatedAt?.toISO() ?? null,
          }))
        )}`
      )

      const identities = await this.channelLinks.listLinkedIdentitiesForUser(userId)
      counts.channelIdentities = identities.length
      await write(`,\n"channelIdentities": ${JSON.stringify(identities)}`)

      const deviceRows = await this.devices.listActiveForUser(userId)
      counts.devices = deviceRows.length
      await write(
        `,\n"devices": ${JSON.stringify(
          deviceRows.map((row) => ({
            id: row.id,
            deviceLabel: row.deviceLabel,
            approxLocation: row.approxLocation,
            signedInAt: row.signedInAt?.toISO() ?? null,
            lastSeenAt: row.lastSeenAt?.toISO() ?? null,
          }))
        )}`
      )

      const vaultFiles = await this.vault.listFiles({ userId, via: 'dashboard' })
      counts.vaultFilesMetadata = vaultFiles.length
      await write(`,\n"vaultFiles": ${JSON.stringify(vaultFiles)}`)

      const deletionRows = await this.deletionRequests.listForUser(userId)
      counts.deletionRequests = deletionRows.length
      await write(
        `,\n"deletionRequests": ${JSON.stringify(
          deletionRows.map((row) => ({
            id: row.id,
            scope: row.scope,
            status: row.status,
            target: row.target,
            appliedAt: row.appliedAt?.toISO() ?? null,
            purgeBefore: row.purgeBefore?.toISO() ?? null,
            createdAt: row.createdAt?.toISO() ?? null,
          }))
        )}`
      )

      const activityRows = await this.activity.listForUser(userId)
      counts.activityLogs = activityRows.length
      await write(`,\n"activityLogs": ${JSON.stringify(activityRows)}`)

      await write(`\n},\n"counts": ${JSON.stringify(counts)}\n}\n`)
      stream.end()
      await once(stream, 'finish')
      await rename(tempPath, finalPath)
    } catch (error) {
      stream.destroy()
      await unlink(tempPath).catch(() => undefined)
      throw error
    }
    logger.use('app').info({ userId, counts }, 'Data export archive built')
    return counts
  }
}

function exportsDir(): string {
  return join(fileURLToPath(app.appRoot), 'storage', 'exports')
}

function archiveKeyForToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

function archiveKeyForHash(tokenHash: Buffer): string {
  return Buffer.from(tokenHash).toString('hex')
}
