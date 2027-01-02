import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import type { JobDefinition } from '#jobs/define_job'
import { reconcileOutboxJob } from '#jobs/queue/reconcile_outbox'
import { sendEmailJob } from '#jobs/mail/send_email'
import { cleanupStaleDevicesJob } from '#jobs/maintenance/cleanup_stale_devices_job'
import { refreshDbipJob } from '#jobs/maintenance/refresh_dbip_job'
import { resumeExpiredPausesJob } from '#jobs/maintenance/resume_expired_pauses_job'
import { telegramInboundJob } from '#jobs/channels/telegram_inbound_job'
import { sendOutboundJob } from '#jobs/channels/send_outbound_job'
import { assistantTurnJob } from '#jobs/conversations/assistant_turn_job'
import { assistantResumeJob } from '#jobs/conversations/assistant_resume_job'
import { expireApprovalsJob } from '#jobs/approvals/expire_approvals_job'
import { reembedJob } from '#jobs/memory/reembed_job'
import { sweepEmbeddingDriftJob } from '#jobs/maintenance/sweep_embedding_drift_job'
import { rotateVaultKeyJob } from '#jobs/vault/rotate_vault_key_job'
import { memoryExtractionJob } from '#jobs/memory/memory_extraction_job'
import { sweepExpiredMemoryImportsJob } from '#jobs/maintenance/sweep_expired_memory_imports_job'
import { purgeChatPicturesJob } from '#jobs/vault/purge_chat_pictures_job'
import { purgeExpiredVaultJob } from '#jobs/vault/purge_expired_job'
import { reconcileVaultOrphansJob } from '#jobs/vault/reconcile_orphans_job'
import { downloadAllVaultJob } from '#jobs/vault/download_all_job'
import { retentionPurgeJob } from '#jobs/privacy/retention_purge_job'
import { temporaryPurgeJob } from '#jobs/privacy/temporary_purge_job'
import { deletionExpiryJob } from '#jobs/privacy/deletion_expiry_job'
import { transferVaultJob } from '#jobs/vault/transfer_job'
import { sweepExternalDeletionsJob } from '#jobs/vault/external_deletion_sweep_job'
import { dataExportJob, sweepExportsJob } from '#jobs/privacy/data_export_job'
import {
  chatAttachmentExtractJob,
  chatAttachmentUnderstandingJob,
  deepSearchBackfillJob,
  fileUnderstandingJob,
  vaultFileExtractJob,
} from '#jobs/vault/file_understanding_job'
import { sweepChatTempJob } from '#jobs/vault/sweep_chat_temp_job'
import { dailyIdeasSweepJob, generateIdeasForUserJob } from '#jobs/tasks/ideas_generation_job'
import { taskDispatchJob } from '#jobs/tasks/task_dispatch_job'
import { taskSweeperJob } from '#jobs/tasks/task_sweeper_job'
import { taskNotificationDeliverJob } from '#jobs/tasks/notification_delivery_job'
import { reminderFireJob } from '#jobs/schedule/reminder_fire_job'
import { facebookScheduledPostJob } from '#jobs/connections/facebook_scheduled_post_job'
import { facebookScheduleReconcileJob } from '#jobs/connections/facebook_schedule_reconcile_job'
import { reminderReconcileJob } from '#jobs/schedule/reminder_reconcile_job'
import { monitorCheckJob } from '#jobs/monitoring/monitor_check_job'
import { monitorReconcileJob } from '#jobs/monitoring/monitor_reconcile_job'
import { feedRefreshJob } from '#jobs/feed/feed_refresh_job'
import { feedReconcileJob } from '#jobs/feed/feed_reconcile_job'
import { feedPurgeJob } from '#jobs/feed/feed_purge_job'
import { execRequestJob } from '#jobs/execution/exec_request_job'
import { cleanupOrphanSpaceItemsJob } from '#jobs/spaces/cleanup_orphan_space_items_job'
import { screenControlSessionJob } from '#jobs/screen_control/screen_control_session_job'
import { sweepScreenControlSessionsJob } from '#jobs/screen_control/sweep_screen_control_sessions_job'
import { updateCheckJob } from '#jobs/system/update_check_job'

/**
 * Registry of the application's background jobs.
 *
 * Job definitions (see `app/jobs/define_job.ts`) are added here as features
 * land, and this preload registers them with the queue integration so they
 * can be enqueued and processed. Registering definitions only stores them:
 * no Redis connection is opened until a job is enqueued or a worker starts,
 * so booting the app (including ace commands such as migrations) never
 * depends on Redis. Repeating schedules are registered best-effort below:
 * a failed schedule (Redis unreachable) only logs a warning, so booting
 * still never depends on Redis. Tests may register additional test-only
 * definitions on the same singleton via its `register()` method.
 */
export const jobDefinitions: JobDefinition[] = [
  reconcileOutboxJob,
  sendEmailJob,
  cleanupStaleDevicesJob,
  refreshDbipJob,
  resumeExpiredPausesJob,
  telegramInboundJob,
  sendOutboundJob,
  assistantTurnJob,
  assistantResumeJob,
  expireApprovalsJob,
  reembedJob,
  sweepEmbeddingDriftJob,
  rotateVaultKeyJob,
  memoryExtractionJob,
  sweepExpiredMemoryImportsJob,
  purgeChatPicturesJob,
  purgeExpiredVaultJob,
  reconcileVaultOrphansJob,
  downloadAllVaultJob,
  retentionPurgeJob,
  temporaryPurgeJob,
  deletionExpiryJob,
  transferVaultJob,
  sweepExternalDeletionsJob,
  dataExportJob,
  sweepExportsJob,
  vaultFileExtractJob,
  fileUnderstandingJob,
  chatAttachmentExtractJob,
  chatAttachmentUnderstandingJob,
  deepSearchBackfillJob,
  sweepChatTempJob,
  generateIdeasForUserJob,
  dailyIdeasSweepJob,
  taskDispatchJob,
  taskSweeperJob,
  taskNotificationDeliverJob,
  reminderFireJob,
  facebookScheduledPostJob,
  facebookScheduleReconcileJob,
  reminderReconcileJob,
  monitorCheckJob,
  monitorReconcileJob,
  feedRefreshJob,
  feedReconcileJob,
  feedPurgeJob,
  cleanupOrphanSpaceItemsJob,
  updateCheckJob,
  screenControlSessionJob,
  sweepScreenControlSessionsJob,
  // EX-12: the exec wire definition. Registered here so the shape is
  // part of the app's job registry, but exec jobs live on the
  // DEDICATED exec Redis (see RedisExecTransport) — core workers never
  // serve them, and the handler dead-letters if one ever lands here.
  // Dispatch is synchronous request/response inside step execution
  // (the step row is the record, EX-19), so no outbox row is written.
  execRequestJob,
]

const queue = await app.container.make('queue')
queue.register(...jobDefinitions)

const DAY_MS = 24 * 60 * 60 * 1000
try {
  await queue.schedule(cleanupStaleDevicesJob.name, DAY_MS)
  await queue.schedule(refreshDbipJob.name, 30 * DAY_MS)
  await queue.schedule(resumeExpiredPausesJob.name, 5 * 60 * 1000)
  await queue.schedule(expireApprovalsJob.name, 5 * 60 * 1000)
  await queue.schedule(sweepEmbeddingDriftJob.name, DAY_MS)
  await queue.schedule(sweepExpiredMemoryImportsJob.name, 60 * 60 * 1000)
  await queue.schedule(purgeExpiredVaultJob.name, DAY_MS)
  await queue.schedule(purgeChatPicturesJob.name, 60 * 60 * 1000)
  await queue.schedule(reconcileVaultOrphansJob.name, DAY_MS)
  await queue.schedule(retentionPurgeJob.name, DAY_MS)
  await queue.schedule(temporaryPurgeJob.name, 60 * 60 * 1000)
  await queue.schedule(deletionExpiryJob.name, DAY_MS)
  await queue.schedule(sweepExternalDeletionsJob.name, DAY_MS)
  await queue.schedule(sweepExportsJob.name, 60 * 60 * 1000)
  await queue.schedule(sweepChatTempJob.name, 60 * 60 * 1000)
  await queue.schedule(dailyIdeasSweepJob.name, DAY_MS)
  await queue.schedule(taskSweeperJob.name, 60 * 1000)
  await queue.schedule(reminderReconcileJob.name, 60 * 1000)
  await queue.schedule(monitorReconcileJob.name, 60 * 1000)
  await queue.schedule(facebookScheduleReconcileJob.name, 60 * 1000)
  await queue.schedule(feedReconcileJob.name, 60 * 1000)
  await queue.schedule(sweepScreenControlSessionsJob.name, 60 * 1000)
  await queue.schedule(feedPurgeJob.name, DAY_MS)
  // K069 (§7.2): weekly orphan sweep for space_items.
  await queue.schedule(cleanupOrphanSpaceItemsJob.name, 7 * DAY_MS)
  // K075 (OSS-10, P011): daily zero-telemetry release update check.
  await queue.schedule(updateCheckJob.name, DAY_MS)
} catch (error) {
  logger.warn(
    { err: error },
    'Failed to register maintenance job schedules; they will be registered on the next boot with Redis reachable'
  )
}
