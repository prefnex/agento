/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import { middleware } from '#start/kernel'
import {
  aiFetchModelsLimiter,
  authLoginLimiter,
  authSignupLimiter,
  emailVerificationResendLimiter,
  passwordResetLimiter,
  reauthLimiter,
  telegramTestLimiter,
  twoFactorLimiter,
  vaultKeyLimiter,
  vaultUploadLimiter,
} from '#start/limiter'
import { controllers } from '#generated/controllers'
import router from '@adonisjs/core/services/router'
import transmit from '@adonisjs/transmit/services/main'
import { webhookLimiter, assistantMessageLimiter } from '#start/limiter'

// Live site updates (T108 RT-02): every Transmit route sits behind auth —
// the SSE stream and the subscribe/unsubscribe posts carry the session
// cookie, and channel authorization (start/transmit.ts) then scopes each
// user to their own channel.
transmit.registerRoutes((route) => {
  route.middleware(middleware.auth())
})

router.get('/', [controllers.Home, 'index']).as('home')

// Unauthenticated machine health probe (OPS-07): verifies Postgres and Redis
// for Docker HEALTHCHECK, systemd, reverse proxies, and install.sh.
router.get('/health', [controllers.Health, 'index']).as('health')

// Readiness probe (SO-13): separate from liveness — answers 503 while this
// process drains so the load balancer leaves rotation before exit, while
// /health above keeps reporting liveness until the process actually stops.
router.get('/ready', [controllers.Readiness, 'index']).as('readiness')

// Telegram webhook (CH-13): machine endpoint outside the session/auth
// groups below; CSRF-exempt via shield exceptRoutes, authenticated by
// the Telegram secret token header inside the ingest service.
router
  .post('/telegram/webhook', [controllers.channels.TelegramWebhook])
  .as('telegram.webhook')
  .use(webhookLimiter)

router.post('locale', [controllers.locale.Locale, 'store']).as('locale.store')

router
  .get('/verify-email', [controllers.account.EmailVerification, 'notice'])
  .as('email_verification.notice')
router
  .get('/verify-email/confirm/:token', [controllers.account.EmailVerification, 'confirm'])
  .as('email_verification.confirm')
router
  .get('/confirm-email-change/:token', [
    controllers.settings.SecuritySettings,
    'confirmEmailChange',
  ])
  .as('email_change.confirm')

router
  .group(() => {
    router.get('signup', [controllers.NewAccount, 'create'])
    router.post('signup', [controllers.NewAccount, 'store']).use(authSignupLimiter)

    router.get('login', [controllers.Session, 'create'])
    router.post('login', [controllers.Session, 'store']).use(authLoginLimiter)

    router.get('login/2fa', [controllers.account.TwoFactor, 'challenge']).as('two_factor.challenge')
    router
      .post('login/2fa', [controllers.account.TwoFactor, 'verify'])
      .as('two_factor.verify')
      .use(twoFactorLimiter)
    router
      .post('login/passkey/options', [controllers.account.Passkey, 'authenticationOptions'])
      .as('login.passkey.options')
      .use(authLoginLimiter)
    router
      .post('login/passkey/verify', [controllers.account.Passkey, 'verifyAuthentication'])
      .as('login.passkey.verify')
      .use(authLoginLimiter)

    router
      .get('forgot-password', [controllers.account.PasswordReset, 'forgot'])
      .as('password_reset.forgot')
    router
      .post('forgot-password', [controllers.account.PasswordReset, 'send'])
      .as('password_reset.send')
      .use(passwordResetLimiter)
    router
      .get('reset-password/:token', [controllers.account.PasswordReset, 'edit'])
      .as('password_reset.edit')
    router
      .post('reset-password', [controllers.account.PasswordReset, 'update'])
      .as('password_reset.update')
  })
  .use(middleware.guest())

router
  .group(() => {
    router
      .get('/dashboard', [controllers.Dashboard, 'index'])
      .as('dashboard')
      .use(middleware.requireTerms())
    router
      .get('/chats', [controllers.chats.Chats, 'index'])
      .as('chats.index')
      .use(middleware.requireTerms())
    router
      .post('/chats', [controllers.chats.Chats, 'store'])
      .as('chats.store')
      .use(middleware.requireTerms())
    router
      .get('/chats/:id', [controllers.chats.Chats, 'show'])
      .as('chats.show')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/chats/:id/messages', [controllers.chats.Chats, 'storeMessage'])
      .as('chats.messages.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(assistantMessageLimiter)
    router
      .put('/chats/:id/thinking', [controllers.chats.Chats, 'updateThinking'])
      .as('chats.thinking.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/chats/:id/voice', [controllers.voice.VoiceConversations, 'store'])
      .as('chats.voice.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(assistantMessageLimiter)
    router
      .post('/chats/:id/files', [controllers.chats.Chats, 'storeFile'])
      .as('chats.files.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.vaultBodyParser())
      .use(assistantMessageLimiter)
      .use(vaultUploadLimiter)
    router
      .get('/tasks', [controllers.tasks.Tasks, 'index'])
      .as('tasks.index')
      .use(middleware.requireTerms())
    router
      .get('/tasks/ideas', [controllers.tasks.Ideas, 'index'])
      .as('tasks.ideas.index')
      .use(middleware.requireTerms())
    router
      .post('/tasks/ideas/refresh', [controllers.tasks.Ideas, 'refresh'])
      .as('tasks.ideas.refresh')
      .use(middleware.requireTerms())
    router
      .post('/tasks/ideas/:id/start', [controllers.tasks.Ideas, 'start'])
      .as('tasks.ideas.start')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/ideas/:id/dismiss', [controllers.tasks.Ideas, 'dismiss'])
      .as('tasks.ideas.dismiss')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/ideas/:id/snooze', [controllers.tasks.Ideas, 'snooze'])
      .as('tasks.ideas.snooze')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/feed', [controllers.feed.Feed, 'index'])
      .as('feed.index')
      .use(middleware.requireTerms())
    router
      .post('/feed', [controllers.feed.Feed, 'save'])
      .as('feed.save')
      .use(middleware.requireTerms())
    router
      .post('/feed/refresh', [controllers.feed.Feed, 'refresh'])
      .as('feed.refresh')
      .use(middleware.requireTerms())
    router
      .post('/feed/status', [controllers.feed.Feed, 'setStatus'])
      .as('feed.setStatus')
      .use(middleware.requireTerms())
    router
      .post('/feed/items/:id/discuss', [controllers.feed.Feed, 'discuss'])
      .as('feed.discuss')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/goals', [controllers.tasks.Tasks, 'storeGoal'])
      .as('tasks.goals.store')
      .use(middleware.requireTerms())
    router
      .patch('/tasks/goals/:id', [controllers.tasks.Tasks, 'updateGoal'])
      .as('tasks.goals.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/:id/pause', [controllers.tasks.Tasks, 'pause'])
      .as('tasks.pause')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/:id/resume', [controllers.tasks.Tasks, 'resume'])
      .as('tasks.resume')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/:id/request-approval', [controllers.tasks.Tasks, 'requestApproval'])
      .as('tasks.requestApproval')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/tasks/:id/cancel', [controllers.tasks.Tasks, 'cancel'])
      .as('tasks.cancel')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/schedule', [controllers.schedule.Schedule, 'index'])
      .as('schedule.index')
      .use(middleware.requireTerms())
    router
      .post('/schedule/reminders', [controllers.schedule.Schedule, 'storeReminder'])
      .as('schedule.reminders.store')
      .use(middleware.requireTerms())
    router
      .patch('/schedule/reminders/:id', [controllers.schedule.Schedule, 'updateReminder'])
      .as('schedule.reminders.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/reminders/:id/cancel', [controllers.schedule.Schedule, 'cancelReminder'])
      .as('schedule.reminders.cancel')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/reminders/:id/snooze', [controllers.schedule.Schedule, 'snoozeReminder'])
      .as('schedule.reminders.snooze')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/monitors/:id/stop', [controllers.schedule.Schedule, 'stopMonitor'])
      .as('schedule.monitors.stop')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/monitors/:id/extend', [controllers.schedule.Schedule, 'extendMonitor'])
      .as('schedule.monitors.extend')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/digest', [controllers.schedule.Schedule, 'saveDigest'])
      .as('schedule.digest.save')
      .use(middleware.requireTerms())
    router
      .post('/schedule/suggestions/:id/accept', [controllers.schedule.Schedule, 'acceptSuggestion'])
      .as('schedule.suggestions.accept')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/schedule/suggestions/:id/dismiss', [
        controllers.schedule.Schedule,
        'dismissSuggestion',
      ])
      .as('schedule.suggestions.dismiss')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/memory', [controllers.memory.Memory, 'index'])
      .as('memory.index')
      .use(middleware.requireTerms())
    router
      .get('/memory/import', [controllers.memory.Memory, 'showImport'])
      .as('memory.importShow')
      .use(middleware.requireTerms())
    router
      .post('/memory/import', [controllers.memory.Memory, 'storeImport'])
      .as('memory.importStore')
      .use(middleware.requireTerms())
    router
      .get('/memory/import/:id', [controllers.memory.Memory, 'showImportReview'])
      .as('memory.importReview')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/memory/import/:id/select', [controllers.memory.Memory, 'selectImport'])
      .as('memory.importSelect')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/memory/import/:id', [controllers.memory.Memory, 'cancelImport'])
      .as('memory.importCancel')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/memory/auto-memory', [controllers.memory.Memory, 'updateAutoMemory'])
      .as('memory.autoMemory')
      .use(middleware.requireTerms())
    router
      .patch('/memory/pending/:id/confirm', [controllers.memory.Memory, 'confirmPending'])
      .as('memory.confirmPending')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/memory/pending/:id', [controllers.memory.Memory, 'dismissPending'])
      .as('memory.dismissPending')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/memory/:id', [controllers.memory.Memory, 'update'])
      .as('memory.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/memory/:id', [controllers.memory.Memory, 'destroy'])
      .as('memory.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/vault', [controllers.vault.Vault, 'index'])
      .as('vault.index')
      .use(middleware.requireTerms())
    router
      .post('/vault/files', [controllers.vault.Vault, 'upload'])
      .as('vault.files.store')
      .use(middleware.requireTerms())
      .use(middleware.vaultBodyParser())
      .use(vaultUploadLimiter)
    router
      .get('/vault/files/:id/download', [controllers.vault.Vault, 'download'])
      .as('vault.files.download')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/vault/files/:id/preview', [controllers.vault.Vault, 'preview'])
      .as('vault.files.preview')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/vault/files/:id', [controllers.vault.Vault, 'renameFile'])
      .as('vault.files.rename')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/vault/files/:id/move', [controllers.vault.Vault, 'moveFile'])
      .as('vault.files.move')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/vault/files/:id', [controllers.vault.Vault, 'trashFile'])
      .as('vault.files.trash')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/files/:id/restore', [controllers.vault.Vault, 'restoreFile'])
      .as('vault.files.restore')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/folders', [controllers.vault.Vault, 'storeFolder'])
      .as('vault.folders.store')
      .use(middleware.requireTerms())
    router
      .patch('/vault/folders/:id', [controllers.vault.Vault, 'renameFolder'])
      .as('vault.folders.rename')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/vault/folders/:id/move', [controllers.vault.Vault, 'moveFolder'])
      .as('vault.folders.move')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/vault/folders/:id', [controllers.vault.Vault, 'destroyFolder'])
      .as('vault.folders.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/locations', [controllers.vault.Vault, 'storeLocation'])
      .as('vault.locations.store')
      .use(middleware.requireTerms())
    router
      .post('/vault/locations/:id/default', [controllers.vault.Vault, 'setDefaultLocation'])
      .as('vault.locations.default')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/locations/:id/disconnect', [controllers.vault.Vault, 'disconnectLocation'])
      .as('vault.locations.disconnect')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/files/:id/transfer', [controllers.vault.Vault, 'transferFile'])
      .as('vault.files.transfer')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/transfers/:id/resume', [controllers.vault.Vault, 'resumeTransfer'])
      .as('vault.transfers.resume')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/vault/files/:id/understand-retry', [controllers.vault.Vault, 'retryUnderstanding'])
      .as('vault.files.understandRetry')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/vault/deep-search', [controllers.vault.Vault, 'updateDeepSearch'])
      .as('vault.deepSearch.update')
      .use(middleware.requireTerms())
    router
      .post('/vault/download-all', [controllers.vault.Vault, 'requestDownloadAll'])
      .as('vault.downloadAll.store')
      .use(middleware.requireTerms())
    router
      .get('/vault/download-all/:token', [controllers.vault.Vault, 'consumeDownloadAll'])
      .as('vault.downloadAll.consume')
      .use(middleware.requireTerms())
    // Spaces (K069): grouping by reference; pages land in K071.
    router
      .get('/spaces', [controllers.spaces.Spaces, 'index'])
      .as('spaces.index')
      .use(middleware.requireTerms())
    router
      .post('/spaces', [controllers.spaces.Spaces, 'store'])
      .as('spaces.store')
      .use(middleware.requireTerms())
    router
      .get('/spaces/:id', [controllers.spaces.Spaces, 'show'])
      .as('spaces.show')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .patch('/spaces/:id', [controllers.spaces.Spaces, 'update'])
      .as('spaces.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/spaces/:id', [controllers.spaces.Spaces, 'destroy'])
      .as('spaces.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/spaces/:id/items', [controllers.spaces.Spaces, 'addItem'])
      .as('spaces.items.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/spaces/:id/items/remove', [controllers.spaces.Spaces, 'removeItem'])
      .as('spaces.items.remove')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/spaces/:id/chats', [controllers.spaces.Spaces, 'startSideChat'])
      .as('spaces.chats.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/connections', [controllers.connections.Connections, 'index'])
      .as('connections.index')
      .use(middleware.requireTerms())
    // Registered before `/:id` actions so a connector id is never
    // captured as a connection id (uuid matcher on :id below).
    router
      .get('/connections/:connector/callback', [controllers.connections.Connections, 'callback'])
      .as('connections.oauth.callback')
      .where('connector', /^[a-z][a-z_]*$/)
      .use(middleware.requireTerms())
    router
      .patch('/connections/:id/access-level', [
        controllers.connections.Connections,
        'setAccessLevel',
      ])
      .as('connections.accessLevel.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/connections/:id/disconnect', [controllers.connections.Connections, 'disconnect'])
      .as('connections.disconnect')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/connections/:id/permissions', [
        controllers.connections.Connections,
        'grantPermission',
      ])
      .as('connections.permissions.store')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/connections/:id/permissions', [
        controllers.connections.Connections,
        'revokePermission',
      ])
      .as('connections.permissions.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/admin/connectors', [controllers.admin.ConnectorsSettings, 'show'])
      .as('admin.connectors.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/connectors/credentials', [controllers.admin.ConnectorsSettings, 'update'])
      .as('admin.connectors.credentials.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/connectors/clear', [controllers.admin.ConnectorsSettings, 'clear'])
      .as('admin.connectors.credentials.clear')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/connectors/enabled', [controllers.admin.ConnectorsSettings, 'setEnabled'])
      .as('admin.connectors.enabled.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/connectors/limits', [controllers.admin.ConnectorsSettings, 'setMaxActive'])
      .as('admin.connectors.limits.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/vault/support-open', [controllers.vault.SupportOpen, 'store'])
      .as('vault.supportOpen.store')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/storage-backends', [controllers.admin.StorageBackends, 'show'])
      .as('admin.storageBackends.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/storage-backends/primary', [controllers.admin.StorageBackends, 'setPrimary'])
      .as('admin.storageBackends.primary.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/accounts', [controllers.admin.InstanceAccounts, 'show'])
      .as('admin.accounts.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/accounts', [controllers.admin.InstanceAccounts, 'store'])
      .as('admin.accounts.store')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/accounts/:id/suspend', [controllers.admin.InstanceAccounts, 'suspend'])
      .as('admin.accounts.suspend')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/accounts/:id/restore', [controllers.admin.InstanceAccounts, 'restore'])
      .as('admin.accounts.restore')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/storage-backends/limits', [controllers.admin.StorageBackends, 'updateLimits'])
      .as('admin.storageBackends.limits.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/storage-backends', [controllers.admin.StorageBackends, 'store'])
      .as('admin.storageBackends.store')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/storage-backends/:id', [controllers.admin.StorageBackends, 'update'])
      .as('admin.storageBackends.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/goal-categories', [controllers.admin.GoalCategories, 'show'])
      .as('admin.goalCategories.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/goal-categories/:id', [controllers.admin.GoalCategories, 'update'])
      .as('admin.goalCategories.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/memory/:id/forget', [controllers.privacy.Erasure, 'forgetItem'])
      .as('privacy.forgetItem')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/topic', [controllers.privacy.Erasure, 'forgetTopic'])
      .as('privacy.forgetTopic')
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/conversation/:id', [controllers.privacy.Erasure, 'forgetConversation'])
      .as('privacy.forgetConversation')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/file', [controllers.privacy.Erasure, 'forgetFile'])
      .as('privacy.forgetFile')
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/everything', [controllers.privacy.Erasure, 'forgetEverything'])
      .as('privacy.forgetEverything')
      .use(middleware.requireTerms())
    router
      .get('/privacy/forget/:id', [controllers.privacy.Erasure, 'showPreview'])
      .as('privacy.forgetPreview')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/:id/confirm', [controllers.privacy.Erasure, 'confirm'])
      .as('privacy.forgetConfirm')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/privacy/forget/:id/cancel', [controllers.privacy.Erasure, 'cancel'])
      .as('privacy.forgetCancel')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/terms/accept', [controllers.account.TermsAcceptance, 'show'])
      .as('terms.accept.show')
    router
      .post('/terms/accept', [controllers.account.TermsAcceptance, 'store'])
      .as('terms.accept.store')
    router
      .post('/verify-email/resend', [controllers.account.EmailVerification, 'resend'])
      .as('email_verification.resend')
      .use(emailVerificationResendLimiter)
    router.post('logout', [controllers.Session, 'destroy'])
    router
      .get('/settings/account', [controllers.settings.AccountSettings, 'show'])
      .as('settings.account.show')
      .use(middleware.requireTerms())
    router
      .patch('/settings/account', [controllers.settings.AccountSettings, 'update'])
      .as('settings.account.update')
      .use(middleware.requireTerms())
    router
      .post('/settings/account/pause', [controllers.account.AccountLifecycle, 'pause'])
      .as('settings.account.pause')
      .use(middleware.requireTerms())
    router
      .post('/settings/account/resume', [controllers.account.AccountLifecycle, 'resume'])
      .as('settings.account.resume')
      .use(middleware.requireTerms())
    router
      .post('/settings/account/close', [controllers.account.AccountLifecycle, 'close'])
      .as('settings.account.close')
      .use(middleware.requireTerms())
    router
      .get('/settings/channels', [controllers.settings.ChannelSettings, 'show'])
      .as('settings.channels.show')
      .use(middleware.requireTerms())
    router
      .post('/settings/channels/telegram/link-code', [
        controllers.settings.ChannelSettings,
        'store',
      ])
      .as('settings.channels.telegram.linkCode')
      .use(middleware.requireTerms())
    router
      .delete('/settings/channels/telegram/:id', [controllers.settings.ChannelSettings, 'destroy'])
      .as('settings.channels.telegram.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/account/closed', [controllers.account.AccountLifecycle, 'showClosed'])
      .as('account.closed.show')
    router
      .post('/account/reopen', [controllers.account.AccountLifecycle, 'reopen'])
      .as('account.closed.reopen')
    router
      .post('/settings/reauth', [controllers.account.Reauth, 'store'])
      .as('settings.reauth.store')
      .use(middleware.requireTerms())
      .use(reauthLimiter)
    router
      .get('/settings/security', [controllers.settings.SecuritySettings, 'show'])
      .as('settings.security.show')
      .use(middleware.requireTerms())
    router
      .post('/settings/security/password', [
        controllers.settings.SecuritySettings,
        'updatePassword',
      ])
      .as('settings.security.password.update')
      .use(middleware.requireTerms())
    router
      .post('/settings/account/email', [
        controllers.settings.SecuritySettings,
        'requestEmailChange',
      ])
      .as('settings.account.email.request')
      .use(middleware.requireTerms())
    router
      .post('/settings/security/2fa/setup', [controllers.account.TwoFactor, 'beginSetup'])
      .as('settings.security.twoFactor.setup')
      .use(middleware.requireTerms())
    router
      .post('/settings/security/2fa/confirm', [controllers.account.TwoFactor, 'confirmSetup'])
      .as('settings.security.twoFactor.confirm')
      .use(middleware.requireTerms())
      .use(twoFactorLimiter)
    router
      .post('/settings/security/2fa/recovery-codes', [
        controllers.account.TwoFactor,
        'regenerateRecoveryCodes',
      ])
      .as('settings.security.twoFactor.recoveryCodes')
      .use(middleware.requireTerms())
    router
      .delete('/settings/security/2fa', [controllers.account.TwoFactor, 'disable'])
      .as('settings.security.twoFactor.destroy')
      .use(middleware.requireTerms())
    router
      .post('/settings/security/passkeys/options', [
        controllers.account.Passkey,
        'registrationOptions',
      ])
      .as('settings.security.passkeys.options')
      .use(middleware.requireTerms())
    router
      .post('/settings/security/passkeys', [controllers.account.Passkey, 'register'])
      .as('settings.security.passkeys.store')
      .use(middleware.requireTerms())
    router
      .delete('/settings/security/passkeys/:id', [controllers.account.Passkey, 'destroy'])
      .as('settings.security.passkeys.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .delete('/settings/security/devices/:id', [controllers.account.Devices, 'destroy'])
      .as('settings.security.devices.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .post('/settings/security/devices/revoke-others', [
        controllers.account.Devices,
        'revokeOthers',
      ])
      .as('settings.security.devices.revokeOthers')
      .use(middleware.requireTerms())
    router
      .get('/settings/security/vault-key/export', [
        controllers.settings.VaultKeySettings,
        'exportBundle',
      ])
      .as('settings.security.vaultKey.export')
      .use(middleware.requireTerms())
      .use(vaultKeyLimiter)
    router
      .post('/settings/security/vault-key/rotate', [
        controllers.settings.VaultKeySettings,
        'rotate',
      ])
      .as('settings.security.vaultKey.rotate')
      .use(middleware.requireTerms())
      .use(vaultKeyLimiter)
    router
      .post('/settings/reauth/passkey/options', [controllers.account.Passkey, 'reauthOptions'])
      .as('settings.reauth.passkey.options')
      .use(middleware.requireTerms())
      .use(reauthLimiter)
    router
      .post('/settings/reauth/passkey/verify', [controllers.account.Passkey, 'verifyReauth'])
      .as('settings.reauth.passkey.verify')
      .use(middleware.requireTerms())
      .use(reauthLimiter)
    router.get('/admin', [controllers.Admin, 'index']).as('admin').use(middleware.admin())
    router
      .get('/admin/instance', [controllers.admin.InstanceSettings, 'show'])
      .as('admin.instance.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/general', [controllers.admin.InstanceSettings, 'updateGeneral'])
      .as('admin.instance.general.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/registration', [
        controllers.admin.InstanceSettings,
        'updateRegistration',
      ])
      .as('admin.instance.registration.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/legal', [controllers.admin.InstanceSettings, 'updateLegal'])
      .as('admin.instance.legal.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/mail', [controllers.admin.InstanceSettings, 'updateMail'])
      .as('admin.instance.mail.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/instance/mail/test', [controllers.admin.InstanceSettings, 'sendTestMail'])
      .as('admin.instance.mail.test')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/security', [controllers.admin.InstanceSettings, 'updateSecurity'])
      .as('admin.instance.security.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/lifecycle', [controllers.admin.InstanceSettings, 'updateLifecycle'])
      .as('admin.instance.lifecycle.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/retention-options', [
        controllers.admin.InstanceSettings,
        'updateRetentionOptions',
      ])
      .as('admin.instance.retentionOptions.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/data-export', [
        controllers.admin.InstanceSettings,
        'updateDataExport',
      ])
      .as('admin.instance.dataExport.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/instance/task-caps', [controllers.admin.InstanceSettings, 'updateTaskCaps'])
      .as('admin.instance.taskCaps.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/channels', [controllers.admin.ChannelsSettings, 'show'])
      .as('admin.channels.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/channels/telegram/connect', [controllers.admin.ChannelsSettings, 'connect'])
      .as('admin.channels.connect')
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(telegramTestLimiter)
    router
      .post('/admin/channels/test', [controllers.admin.ChannelsSettings, 'test'])
      .as('admin.channels.test')
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(telegramTestLimiter)
    router
      .post('/admin/channels/telegram/rotate-secret', [
        controllers.admin.ChannelsSettings,
        'rotateSecret',
      ])
      .as('admin.channels.rotateSecret')
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(telegramTestLimiter)
    router
      .post('/admin/channels/telegram/reregister', [
        controllers.admin.ChannelsSettings,
        'reregister',
      ])
      .as('admin.channels.reregister')
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(telegramTestLimiter)
    router
      .post('/admin/channels/telegram/disconnect', [
        controllers.admin.ChannelsSettings,
        'disconnect',
      ])
      .as('admin.channels.disconnect')
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(telegramTestLimiter)
    router
      .get('/settings/system', [controllers.settings.SystemSettings, 'show'])
      .as('settings.system.show')
      .use(middleware.requireTerms())
    router
      .get('/settings/assistant', [controllers.settings.AssistantSettings, 'show'])
      .as('settings.assistant.show')
      .use(middleware.requireTerms())
    router
      .patch('/settings/assistant', [controllers.settings.AssistantSettings, 'update'])
      .as('settings.assistant.update')
      .use(middleware.requireTerms())
    router
      .post('/assistant/welcome', [controllers.personalization.Welcome, 'store'])
      .as('assistant.welcome.store')
      .use(middleware.requireTerms())
      .use(assistantMessageLimiter)
    router
      .post('/assistant/welcome/drafts/:id', [controllers.personalization.Welcome, 'saveDraft'])
      .as('assistant.welcome.saveDraft')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/assistant/files/:file', [controllers.personalization.AssistantFiles, 'show'])
      .as('assistant.files.show')
      .where('file', /^(soul|style|memory)$/)
      .use(middleware.requireTerms())
    router
      .put('/assistant/files/memory', [controllers.personalization.AssistantFiles, 'updateMemory'])
      .as('assistant.files.updateMemory')
      .use(middleware.requireTerms())
    router
      .put('/assistant/files/:kind', [controllers.personalization.AssistantFiles, 'update'])
      .as('assistant.files.update')
      .use(middleware.requireTerms())
    router
      .post('/assistant/files/:kind/versions/:id/restore', [
        controllers.personalization.AssistantFiles,
        'restore',
      ])
      .as('assistant.files.restore')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
    router
      .get('/settings/appearance', [controllers.settings.AppearanceSettings, 'show'])
      .as('settings.appearance.show')
      .use(middleware.requireTerms())
    router
      .patch('/settings/appearance', [controllers.settings.AppearanceSettings, 'update'])
      .as('settings.appearance.update')
      .use(middleware.requireTerms())
    router
      .get('/settings/approvals', [controllers.settings.ApprovalsSettings, 'show'])
      .as('settings.approvals.show')
      .use(middleware.requireTerms())
    router
      .post('/settings/approvals', [controllers.settings.ApprovalsSettings, 'store'])
      .as('settings.approvals.store')
      .use(middleware.requireTerms())
    router
      .delete('/settings/approvals/:id', [controllers.settings.ApprovalsSettings, 'destroy'])
      .as('settings.approvals.destroy')
      .use(middleware.requireTerms())
    router
      .get('/settings/secrets', [controllers.settings.SecretsSettings, 'show'])
      .as('settings.secrets.show')
      .use(middleware.requireTerms())
    router
      .post('/settings/secrets', [controllers.settings.SecretsSettings, 'store'])
      .as('settings.secrets.store')
      .use(middleware.requireTerms())
    router
      .patch('/settings/secrets/:id', [controllers.settings.SecretsSettings, 'rotate'])
      .as('settings.secrets.rotate')
      .use(middleware.requireTerms())
    router
      .delete('/settings/secrets/:id', [controllers.settings.SecretsSettings, 'destroy'])
      .as('settings.secrets.destroy')
      .use(middleware.requireTerms())
    router
      .get('/settings/privacy', [controllers.settings.PrivacySettings, 'show'])
      .as('settings.privacy.show')
      .use(middleware.requireTerms())
    router
      .patch('/settings/privacy/auto-memory', [
        controllers.settings.PrivacySettings,
        'updateAutoMemory',
      ])
      .as('settings.privacy.autoMemory.update')
      .use(middleware.requireTerms())
    router
      .patch('/settings/privacy/retention', [
        controllers.settings.PrivacySettings,
        'updateRetention',
      ])
      .as('settings.privacy.retention.update')
      .use(middleware.requireTerms())
    router
      .post('/settings/privacy/export', [controllers.settings.PrivacySettings, 'requestExport'])
      .as('settings.privacy.export.request')
      .use(middleware.requireTerms())
    router
      .get('/settings/privacy/export/download', [
        controllers.settings.PrivacySettings,
        'downloadExport',
      ])
      .as('settings.privacy.export.download')
      .use(middleware.requireTerms())
    router
      .post('/settings/privacy/erase-everything', [
        controllers.settings.PrivacySettings,
        'eraseEverything',
      ])
      .as('settings.privacy.eraseEverything')
      .use(middleware.requireTerms())
    router
      .get('/approvals/:id', [controllers.approvals.Approvals, 'show'])
      .as('approvals.show')
      .use(middleware.requireTerms())
    router
      .post('/approvals/:id/decide', [controllers.approvals.Approvals, 'decide'])
      .as('approvals.decide')
      .use(middleware.requireTerms())
    router
      .post('/approvals/:id/withdraw', [controllers.approvals.Approvals, 'withdraw'])
      .as('approvals.withdraw')
      .use(middleware.requireTerms())
    router
      .get('/admin/appearance', [controllers.admin.Appearance, 'show'])
      .as('admin.appearance.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/appearance', [controllers.admin.Appearance, 'update'])
      .as('admin.appearance.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/assistant-presets', [controllers.admin.AssistantPresets, 'show'])
      .as('admin.assistantPresets.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/assistant-presets', [controllers.admin.AssistantPresets, 'store'])
      .as('admin.assistantPresets.store')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    // Registered before `/:id` so `defaults` is never captured as an id.
    router
      .patch('/admin/assistant-presets/defaults', [
        controllers.admin.AssistantPresets,
        'updateDefaults',
      ])
      .as('admin.assistantPresets.defaults.update')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/assistant-presets/:id', [controllers.admin.AssistantPresets, 'update'])
      .as('admin.assistantPresets.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .delete('/admin/assistant-presets/:id', [controllers.admin.AssistantPresets, 'destroy'])
      .as('admin.assistantPresets.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .get('/admin/ai-providers', [controllers.admin.AiProviders, 'show'])
      .as('admin.aiProviders.show')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/ai-providers', [controllers.admin.AiProviders, 'store'])
      .as('admin.aiProviders.store')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/ai-providers/:id', [controllers.admin.AiProviders, 'update'])
      .as('admin.aiProviders.update')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .delete('/admin/ai-providers/:id', [controllers.admin.AiProviders, 'destroy'])
      .as('admin.aiProviders.destroy')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .put('/admin/ai-providers/functions/:function', [
        controllers.admin.AiProviders,
        'chooseFunctionModel',
      ])
      .as('admin.aiProviders.chooseFunctionModel')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .put('/admin/ai-providers/voice-worker', [controllers.admin.AiProviders, 'chooseVoiceWorker'])
      .as('admin.aiProviders.chooseVoiceWorker')
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .post('/admin/ai-providers/:id/fetch-models', [controllers.admin.AiProviders, 'fetchModels'])
      .as('admin.aiProviders.fetchModels')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
      .use(aiFetchModelsLimiter)
    router
      .post('/admin/ai-providers/:id/models', [controllers.admin.AiProviders, 'addModel'])
      .as('admin.aiProviders.addModel')
      .where('id', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .patch('/admin/ai-providers/:id/models/:modelId', [
        controllers.admin.AiProviders,
        'updateModel',
      ])
      .as('admin.aiProviders.updateModel')
      .where('id', router.matchers.uuid())
      .where('modelId', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
    router
      .delete('/admin/ai-providers/:id/models/:modelId', [
        controllers.admin.AiProviders,
        'deleteModel',
      ])
      .as('admin.aiProviders.deleteModel')
      .where('id', router.matchers.uuid())
      .where('modelId', router.matchers.uuid())
      .use(middleware.requireTerms())
      .use(middleware.admin())
  })
  .use(middleware.auth())
  .use(middleware.requireActiveAccount())
  .use(middleware.verifiedEmail())
  .use(middleware.requireTwoFactor())

/**
 * Enabled packages' pages (EPG-02, EXT-17): one generic signed-in route;
 * the `WebExtensions` contribution and this gate decide per actor whether
 * the key exists at all, so unauthorized deep links are refused here.
 */
router
  .get('/extensions/:key', [controllers.extensions.WebExtensionPage, 'show'])
  .as('extensions.page.show')
  .where('key', /^[a-z][a-z0-9_]*$/)
  .use(middleware.auth())
  .use(middleware.requireActiveAccount())
  .use(middleware.verifiedEmail())
  .use(middleware.requireTwoFactor())
  .use(middleware.requireTerms())

// Pages the app opens in the browser (T109 API-20, API-21). A visitor who
// has to sign in first is brought back, so `rememberReturn` runs before `auth`.
router
  .group(() => {
    router.get('/app/authorize', [controllers.account.AppAuthorization, 'show']).as('app.authorize')
    router
      .get('/connections/:connector/start', [controllers.connections.Connections, 'start'])
      .as('connections.oauth.start')
      .where('connector', /^[a-z][a-z_]*$/)
  })
  .use(middleware.rememberReturn())
  .use(middleware.auth())
  .use(middleware.requireActiveAccount())
  .use(middleware.verifiedEmail())
  .use(middleware.requireTwoFactor())
  .use(middleware.requireTerms())

router
  .post('/app/authorize', [controllers.account.AppAuthorization, 'store'])
  .as('app.authorize.store')
  .use(middleware.auth())
  .use(middleware.requireActiveAccount())
  .use(middleware.verifiedEmail())
  .use(middleware.requireTwoFactor())
  .use(middleware.requireTerms())
