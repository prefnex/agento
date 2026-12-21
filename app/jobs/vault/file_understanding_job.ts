import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import { defineJob, PermanentJobError, type JobContext } from '#jobs/define_job'
import FileUnderstandingService, {
  CHAT_ATTACHMENT_EXTRACT_JOB_NAME,
  CHAT_ATTACHMENT_UNDERSTANDING_JOB_NAME,
  VAULT_DEEP_BACKFILL_JOB_NAME,
  isPermanentUnderstandingError,
  type ChatAttachmentInput,
} from '#services/vault/file_understanding_service'
import {
  VAULT_FILE_EXTRACT_JOB_NAME,
  VAULT_FILE_UNDERSTANDING_JOB_NAME,
} from '#services/vault/vault_service'

/**
 * Shared failure policy (K051 R4/R10): typed permanent rejections
 * (unsupported/mismatched/over-limit/empty) dead-letter immediately;
 * timeouts and transient model/network errors retry within the
 * bounded attempts, then drop with a keyed warn. The service has
 * already recorded the honest failed state before throwing.
 */
async function guardLeg(
  work: () => Promise<void>,
  context: JobContext,
  logFields: Record<string, unknown>,
  droppedMessage: string
): Promise<void> {
  try {
    await work()
  } catch (error) {
    if (isPermanentUnderstandingError(error)) {
      throw new PermanentJobError('Understanding failed permanently')
    }
    if (context.isFinalAttempt) {
      logger.use('app').warn(
        {
          ...logFields,
          reason: 'understanding_dropped',
          errName: error instanceof Error ? error.name : 'UnknownError',
        },
        droppedMessage
      )
      return
    }
    throw error
  }
}

const chatPayload = {
  userId: vine.string().uuid(),
  messageId: vine.string().uuid(),
  // K090: additive-optional fields — pre-K090 payloads (telegram
  // fileId, no source) still validate, so the job version stays 1.
  source: vine.enum(['telegram', 'upload'] as const).optional(),
  fileId: vine.string().trim().minLength(1).optional(),
  fileName: vine.string().optional(),
  mimeType: vine.string().optional(),
  fileSize: vine.number().optional(),
}

function asChatInput(data: ChatAttachmentInput): ChatAttachmentInput {
  return data
}

/**
 * Vault extraction leg (K051 R4, cpu queue concurrency 1): decrypt +
 * sniff + extract under streaming caps, stage encrypted, enqueue
 * the background summary leg. Enqueued by upload completion and by
 * the UI retry, always `attempts: 2` with a stable per-file job id.
 */
export const vaultFileExtractJob = defineJob({
  name: VAULT_FILE_EXTRACT_JOB_NAME,
  queue: 'cpu',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    fileId: vine.string().uuid(),
  }),
  async handle(data, context) {
    const service = await app.container.make(FileUnderstandingService)
    await guardLeg(
      () => service.stageVaultExtraction(data.userId, data.fileId),
      context,
      { userId: data.userId, fileId: data.fileId },
      'Vault file extraction dropped after bounded retries'
    )
  },
})

/**
 * Vault summary leg (K051 R4, background queue): staging → ENC-40
 * summary + embeddings; deletes staging on success. Missing staging
 * re-enqueues extraction (crash-safe via stable job ids).
 */
export const fileUnderstandingJob = defineJob({
  name: VAULT_FILE_UNDERSTANDING_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
    fileId: vine.string().uuid(),
  }),
  async handle(data, context) {
    const service = await app.container.make(FileUnderstandingService)
    await guardLeg(
      () => service.summarizeStagedVaultFile(data.userId, data.fileId),
      context,
      { userId: data.userId, fileId: data.fileId },
      'Vault file understanding dropped after bounded retries'
    )
  },
})

/**
 * Chat extraction leg (K051 R4, cpu queue): download under the
 * pre-download cap, keep temp bytes for the running turn (R5),
 * extract, stage encrypted.
 */
export const chatAttachmentExtractJob = defineJob({
  name: CHAT_ATTACHMENT_EXTRACT_JOB_NAME,
  queue: 'cpu',
  version: 1,
  payload: vine.create(chatPayload),
  async handle(data, context) {
    const service = await app.container.make(FileUnderstandingService)
    await guardLeg(
      async () => {
        await service.stageChatAttachment(asChatInput(data))
      },
      context,
      { userId: data.userId, messageId: data.messageId },
      'Chat attachment extraction dropped after bounded retries'
    )
  },
})

/**
 * Chat summary leg (K051 R4, background queue): staging → the one
 * `attachment_summary` status shape (R9) on the message.
 */
export const chatAttachmentUnderstandingJob = defineJob({
  name: CHAT_ATTACHMENT_UNDERSTANDING_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create(chatPayload),
  async handle(data, context) {
    const service = await app.container.make(FileUnderstandingService)
    await guardLeg(
      () => service.summarizeStagedChatAttachment(asChatInput(data)),
      context,
      { userId: data.userId, messageId: data.messageId },
      'Chat attachment understanding dropped after bounded retries'
    )
  },
})

/**
 * ENC-42 deep-search backfill (K051): queued by the preference flip
 * transaction. One attempt is enough — a partial backfill just
 * means chunk search covers fewer files until the next flip; the
 * per-file failures are already keyed-logged inside the service.
 */
export const deepSearchBackfillJob = defineJob({
  name: VAULT_DEEP_BACKFILL_JOB_NAME,
  queue: 'background',
  version: 1,
  payload: vine.create({
    userId: vine.string().uuid(),
  }),
  async handle(data) {
    const service = await app.container.make(FileUnderstandingService)
    await service.backfillDeepChunks(data.userId)
  },
})
