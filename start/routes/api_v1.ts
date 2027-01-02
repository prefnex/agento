/*
|--------------------------------------------------------------------------
| The app's API (T109)
|--------------------------------------------------------------------------
|
| JSON only, signed in with a Bearer token. Every route here must be in
| docs/api/openapi.yaml: a test compares the two (API-06).
|
| `apiAccountState` stops an account that has a step to finish. A route
| that finishes a step allows that state and the ones that can wait
| behind it, so no account is stuck between two steps.
|
*/

import { controllers } from '#generated/controllers'
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'
import { API_PREFIX } from '#config/api'
import {
  assistantMessageLimiter,
  authLoginLimiter,
  authSignupLimiter,
  deviceCommandLimiter,
  emailVerificationResendLimiter,
  passwordResetLimiter,
  reauthLimiter,
  twoFactorLimiter,
  vaultKeyLimiter,
  vaultUploadLimiter,
} from '#start/limiter'

const {
  account,
  approvals,
  chats,
  connections,
  feed,
  live,
  memory,
  privacy,
  schedule,
  screenControl,
  settings,
  spaces,
  system,
  tasks,
  vault,
  voice,
} = controllers.api.v1

router
  .group(() => {
    router.get('/instance', [system.Instance, 'show']).as('instance.show')

    router.post('/auth/signup', [account.Auth, 'signup']).as('auth.signup').use(authSignupLimiter)
    router.post('/auth/login', [account.Auth, 'login']).as('auth.login').use(authLoginLimiter)
    router
      .post('/auth/login/2fa', [account.Auth, 'twoFactor'])
      .as('auth.login.two_factor')
      .use(twoFactorLimiter)
    router
      .post('/auth/browser/exchange', [account.Auth, 'browserExchange'])
      .as('auth.browser.exchange')
      .use(authLoginLimiter)
    router
      .post('/auth/forgot-password', [account.PasswordReset, 'store'])
      .as('auth.forgot_password')
      .use(passwordResetLimiter)

    router
      .group(() => {
        // Without `apiAccountState`: these work in any state.
        router.get('/me', [account.Me, 'show']).as('me.show')
        router.post('/auth/logout', [account.Auth, 'logout']).as('auth.logout')
        router.post('/account/reopen', [account.AccountLifecycle, 'reopen']).as('account.reopen')

        router
          .post('/auth/verify-email/resend', [account.EmailVerification, 'resend'])
          .as('auth.verify_email.resend')
          .use(
            middleware.apiAccountState({
              allow: ['EMAIL_NOT_VERIFIED', 'TWO_FACTOR_MANDATORY', 'TERMS_ACCEPTANCE_REQUIRED'],
            })
          )
          .use(emailVerificationResendLimiter)

        router
          .group(() => {
            // Setting 2FA up needs a confirmed identity (IAM-14).
            router
              .post('/auth/reauth', [account.Auth, 'reauth'])
              .as('auth.reauth')
              .use(reauthLimiter)
            // The app shows the 2FA section from it.
            router.get('/settings', [settings.Settings, 'show']).as('settings.show')
            router.get('/terms', [account.Terms, 'show']).as('terms.show')
            router.post('/terms/accept', [account.Terms, 'accept']).as('terms.accept')
            router
              .post('/settings/security/2fa/setup', [settings.SecuritySettings, 'beginTwoFactor'])
              .as('settings.security.two_factor.setup')
            router
              .post('/settings/security/2fa/confirm', [
                settings.SecuritySettings,
                'confirmTwoFactor',
              ])
              .as('settings.security.two_factor.confirm')
              .use(twoFactorLimiter)
          })
          .use(
            middleware.apiAccountState({
              allow: ['TWO_FACTOR_MANDATORY', 'TERMS_ACCEPTANCE_REQUIRED'],
            })
          )

        router
          .group(() => {
            router.get('/conversations', [chats.Conversations, 'index']).as('conversations.index')
            router.post('/conversations', [chats.Conversations, 'store']).as('conversations.store')
            router
              .get('/conversations/sidebar', [chats.Conversations, 'sidebar'])
              .as('conversations.sidebar')
            router
              .get('/conversations/:id/messages', [chats.Conversations, 'messages'])
              .as('conversations.messages.index')
              .where('id', router.matchers.uuid())
            router
              .post('/conversations/:id/messages', [chats.Messages, 'store'])
              .as('conversations.messages.store')
              .where('id', router.matchers.uuid())
              .use(assistantMessageLimiter)
            router
              .put('/conversations/:id/thinking', [chats.Conversations, 'updateThinking'])
              .as('conversations.thinking.update')
              .where('id', router.matchers.uuid())
            router
              .post('/conversations/:id/voice', [voice.VoiceConversations, 'store'])
              .as('conversations.voice.store')
              .where('id', router.matchers.uuid())
              .use(assistantMessageLimiter)
            router
              .post('/conversations/:id/files', [chats.Messages, 'storeFile'])
              .as('conversations.files.store')
              .where('id', router.matchers.uuid())
              .use(middleware.vaultBodyParser())
              .use(assistantMessageLimiter)
              .use(vaultUploadLimiter)

            router
              .get('/screen-control/session', [screenControl.ScreenControl, 'show'])
              .as('screen_control.session.show')
            router
              .post('/screen-control/sessions/:id/pause', [screenControl.ScreenControl, 'pause'])
              .as('screen_control.session.pause')
              .where('id', router.matchers.uuid())
            router
              .post('/screen-control/sessions/:id/resume', [screenControl.ScreenControl, 'resume'])
              .as('screen_control.session.resume')
              .where('id', router.matchers.uuid())
            router
              .post('/screen-control/sessions/:id/stop', [screenControl.ScreenControl, 'stop'])
              .as('screen_control.session.stop')
              .where('id', router.matchers.uuid())
            router
              .post('/screen-control/commands/:id/take', [
                screenControl.ScreenControl,
                'takeCommand',
              ])
              .as('screen_control.commands.take')
              .where('id', router.matchers.uuid())
              .use(deviceCommandLimiter)
            router
              .post('/screen-control/commands/:id/result', [
                screenControl.ScreenControl,
                'answerCommand',
              ])
              .as('screen_control.commands.answer')
              .where('id', router.matchers.uuid())
              .use(deviceCommandLimiter)

            router.get('/live', [live.Live, 'stream']).as('live.stream')
            router.post('/live/subscribe', [live.Live, 'subscribe']).as('live.subscribe')
            router.post('/live/unsubscribe', [live.Live, 'unsubscribe']).as('live.unsubscribe')

            router
              .get('/approvals/:id', [approvals.Approvals, 'show'])
              .as('approvals.show')
              .where('id', router.matchers.uuid())
            router
              .post('/approvals/:id/decide', [approvals.Approvals, 'decide'])
              .as('approvals.decide')
              .where('id', router.matchers.uuid())
            router
              .post('/approvals/:id/withdraw', [approvals.Approvals, 'withdraw'])
              .as('approvals.withdraw')
              .where('id', router.matchers.uuid())

            router.get('/tasks', [tasks.Tasks, 'index']).as('tasks.index')
            router
              .post('/tasks/:id/pause', [tasks.Tasks, 'pause'])
              .as('tasks.pause')
              .where('id', router.matchers.uuid())
            router
              .post('/tasks/:id/resume', [tasks.Tasks, 'resume'])
              .as('tasks.resume')
              .where('id', router.matchers.uuid())
            router
              .post('/tasks/:id/cancel', [tasks.Tasks, 'cancel'])
              .as('tasks.cancel')
              .where('id', router.matchers.uuid())
            router
              .post('/tasks/:id/request-approval', [tasks.Tasks, 'requestApproval'])
              .as('tasks.request_approval')
              .where('id', router.matchers.uuid())
            router.post('/goals', [tasks.Goals, 'store']).as('goals.store')
            router
              .patch('/goals/:id', [tasks.Goals, 'update'])
              .as('goals.update')
              .where('id', router.matchers.uuid())
            router.get('/ideas', [tasks.Ideas, 'index']).as('ideas.index')
            router.post('/ideas/refresh', [tasks.Ideas, 'refresh']).as('ideas.refresh')
            router
              .post('/ideas/:id/start', [tasks.Ideas, 'start'])
              .as('ideas.start')
              .where('id', router.matchers.uuid())
            router
              .post('/ideas/:id/dismiss', [tasks.Ideas, 'dismiss'])
              .as('ideas.dismiss')
              .where('id', router.matchers.uuid())
            router
              .post('/ideas/:id/snooze', [tasks.Ideas, 'snooze'])
              .as('ideas.snooze')
              .where('id', router.matchers.uuid())

            router.get('/schedule', [schedule.Schedule, 'index']).as('schedule.index')
            router.post('/reminders', [schedule.Reminders, 'store']).as('reminders.store')
            router
              .patch('/reminders/:id', [schedule.Reminders, 'update'])
              .as('reminders.update')
              .where('id', router.matchers.uuid())
            router
              .post('/reminders/:id/cancel', [schedule.Reminders, 'cancel'])
              .as('reminders.cancel')
              .where('id', router.matchers.uuid())
            router
              .post('/reminders/:id/snooze', [schedule.Reminders, 'snooze'])
              .as('reminders.snooze')
              .where('id', router.matchers.uuid())
            router
              .post('/monitors/:id/stop', [schedule.Schedule, 'stopMonitor'])
              .as('monitors.stop')
              .where('id', router.matchers.uuid())
            router
              .post('/monitors/:id/extend', [schedule.Schedule, 'extendMonitor'])
              .as('monitors.extend')
              .where('id', router.matchers.uuid())
            router.post('/digest', [schedule.Schedule, 'saveDigest']).as('digest.save')
            router
              .post('/suggestions/:id/accept', [schedule.Schedule, 'acceptSuggestion'])
              .as('suggestions.accept')
              .where('id', router.matchers.uuid())
            router
              .post('/suggestions/:id/dismiss', [schedule.Schedule, 'dismissSuggestion'])
              .as('suggestions.dismiss')
              .where('id', router.matchers.uuid())

            router.get('/feed', [feed.Feed, 'show']).as('feed.show')
            router.put('/feed', [feed.Feed, 'update']).as('feed.update')
            router.post('/feed/status', [feed.Feed, 'setStatus']).as('feed.status')
            router.post('/feed/refresh', [feed.Feed, 'refresh']).as('feed.refresh')
            router
              .post('/feed/items/:id/discuss', [feed.Feed, 'discuss'])
              .as('feed.items.discuss')
              .where('id', router.matchers.uuid())

            router.get('/memories', [memory.Memories, 'index']).as('memories.index')
            router
              .post('/memories/changes', [memory.Memories, 'saveDocument'])
              .as('memories.changes')
            router.patch('/memories/auto', [memory.Memories, 'updateAuto']).as('memories.auto')
            router
              .patch('/memories/:id', [memory.Memories, 'update'])
              .as('memories.update')
              .where('id', router.matchers.uuid())
            router
              .delete('/memories/:id', [memory.Memories, 'destroy'])
              .as('memories.destroy')
              .where('id', router.matchers.uuid())
            router
              .patch('/memories/pending/:id/confirm', [memory.Memories, 'confirmPending'])
              .as('memories.pending.confirm')
              .where('id', router.matchers.uuid())
            router
              .delete('/memories/pending/:id', [memory.Memories, 'dismissPending'])
              .as('memories.pending.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/memory-imports', [memory.MemoryImports, 'store'])
              .as('memory_imports.store')
            router
              .get('/memory-imports/:id', [memory.MemoryImports, 'show'])
              .as('memory_imports.show')
              .where('id', router.matchers.uuid())
            router
              .delete('/memory-imports/:id', [memory.MemoryImports, 'destroy'])
              .as('memory_imports.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/memory-imports/:id/select', [memory.MemoryImports, 'select'])
              .as('memory_imports.select')
              .where('id', router.matchers.uuid())
            router.post('/erasures', [privacy.Erasures, 'store']).as('erasures.store')
            router
              .get('/erasures/:id', [privacy.Erasures, 'show'])
              .as('erasures.show')
              .where('id', router.matchers.uuid())
            router
              .post('/erasures/:id/confirm', [privacy.Erasures, 'confirm'])
              .as('erasures.confirm')
              .where('id', router.matchers.uuid())
            router
              .post('/erasures/:id/cancel', [privacy.Erasures, 'cancel'])
              .as('erasures.cancel')
              .where('id', router.matchers.uuid())

            router.get('/vault', [vault.Vault, 'show']).as('vault.show')
            router
              .patch('/vault/deep-search', [vault.Vault, 'updateDeepSearch'])
              .as('vault.deep_search')
            router
              .post('/vault/files', [vault.VaultFiles, 'store'])
              .as('vault.files.store')
              .use(middleware.vaultBodyParser())
              .use(vaultUploadLimiter)
            router
              .get('/vault/files/:id/download', [vault.VaultFiles, 'download'])
              .as('vault.files.download')
              .where('id', router.matchers.uuid())
            router
              .get('/vault/files/:id/preview', [vault.VaultFiles, 'preview'])
              .as('vault.files.preview')
              .where('id', router.matchers.uuid())
            router
              .patch('/vault/files/:id', [vault.VaultFiles, 'update'])
              .as('vault.files.update')
              .where('id', router.matchers.uuid())
            router
              .delete('/vault/files/:id', [vault.VaultFiles, 'destroy'])
              .as('vault.files.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/files/:id/move', [vault.VaultFiles, 'move'])
              .as('vault.files.move')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/files/:id/restore', [vault.VaultFiles, 'restore'])
              .as('vault.files.restore')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/files/:id/transfer', [vault.VaultFiles, 'transfer'])
              .as('vault.files.transfer')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/files/:id/understand-retry', [vault.VaultFiles, 'retryUnderstanding'])
              .as('vault.files.understand_retry')
              .where('id', router.matchers.uuid())
            router.post('/vault/folders', [vault.VaultFolders, 'store']).as('vault.folders.store')
            router
              .patch('/vault/folders/:id', [vault.VaultFolders, 'update'])
              .as('vault.folders.update')
              .where('id', router.matchers.uuid())
            router
              .delete('/vault/folders/:id', [vault.VaultFolders, 'destroy'])
              .as('vault.folders.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/folders/:id/move', [vault.VaultFolders, 'move'])
              .as('vault.folders.move')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/locations', [vault.Vault, 'storeLocation'])
              .as('vault.locations.store')
            router
              .post('/vault/locations/:id/default', [vault.Vault, 'setDefaultLocation'])
              .as('vault.locations.default')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/locations/:id/disconnect', [vault.Vault, 'disconnectLocation'])
              .as('vault.locations.disconnect')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/transfers/:id/resume', [vault.Vault, 'resumeTransfer'])
              .as('vault.transfers.resume')
              .where('id', router.matchers.uuid())
            router
              .post('/vault/download-all', [vault.Vault, 'requestDownloadAll'])
              .as('vault.download_all.store')
            router
              .get('/vault/download-all/:token/status', [vault.Vault, 'downloadAllStatus'])
              .as('vault.download_all.status')
              .where('token', /^[\w-]+$/)
            router
              .get('/vault/download-all/:token', [vault.Vault, 'downloadAll'])
              .as('vault.download_all.show')
              .where('token', /^[\w-]+$/)

            router.get('/spaces', [spaces.Spaces, 'index']).as('spaces.index')
            router.post('/spaces', [spaces.Spaces, 'store']).as('spaces.store')
            router
              .get('/spaces/:id', [spaces.Spaces, 'show'])
              .as('spaces.show')
              .where('id', router.matchers.uuid())
            router
              .patch('/spaces/:id', [spaces.Spaces, 'update'])
              .as('spaces.update')
              .where('id', router.matchers.uuid())
            router
              .delete('/spaces/:id', [spaces.Spaces, 'destroy'])
              .as('spaces.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/spaces/:id/items', [spaces.Spaces, 'addItem'])
              .as('spaces.items.store')
              .where('id', router.matchers.uuid())
            router
              .post('/spaces/:id/items/remove', [spaces.Spaces, 'removeItem'])
              .as('spaces.items.remove')
              .where('id', router.matchers.uuid())
            router
              .post('/spaces/:id/chats', [spaces.Spaces, 'startSideChat'])
              .as('spaces.chats.store')
              .where('id', router.matchers.uuid())

            router.get('/connections', [connections.Connections, 'index']).as('connections.index')
            router
              .post('/connections/:connector/browser-url', [connections.Connections, 'browserUrl'])
              .as('connections.browser_url')
              .where('connector', /^[a-z][a-z_]*$/)
            router
              .patch('/connections/:id/access-level', [connections.Connections, 'setAccessLevel'])
              .as('connections.access_level')
              .where('id', router.matchers.uuid())
            router
              .post('/connections/:id/disconnect', [connections.Connections, 'disconnect'])
              .as('connections.disconnect')
              .where('id', router.matchers.uuid())
            router
              .post('/connections/:id/permissions', [connections.Connections, 'grantPermission'])
              .as('connections.permissions.store')
              .where('id', router.matchers.uuid())
            router
              .delete('/connections/:id/permissions', [connections.Connections, 'revokePermission'])
              .as('connections.permissions.destroy')
              .where('id', router.matchers.uuid())

            router
              .get('/settings/account', [settings.AccountSettings, 'show'])
              .as('settings.account.show')
            router
              .patch('/settings/account', [settings.AccountSettings, 'update'])
              .as('settings.account.update')
            router
              .post('/settings/account/pause', [settings.AccountSettings, 'pause'])
              .as('settings.account.pause')
            router
              .post('/settings/account/resume', [settings.AccountSettings, 'resume'])
              .as('settings.account.resume')
            router
              .post('/settings/account/close', [settings.AccountSettings, 'close'])
              .as('settings.account.close')
            router
              .post('/settings/account/email', [settings.AccountSettings, 'changeEmail'])
              .as('settings.account.email')
            router
              .get('/settings/security', [settings.SecuritySettings, 'show'])
              .as('settings.security.show')
            router
              .post('/settings/security/password', [settings.SecuritySettings, 'changePassword'])
              .as('settings.security.password')
            router
              .post('/settings/security/2fa/recovery-codes', [
                settings.SecuritySettings,
                'regenerateRecoveryCodes',
              ])
              .as('settings.security.recovery_codes')
            router
              .delete('/settings/security/2fa', [settings.SecuritySettings, 'disableTwoFactor'])
              .as('settings.security.two_factor.destroy')
            router
              .post('/settings/security/passkeys/browser-url', [
                settings.SecuritySettings,
                'passkeyBrowserUrl',
              ])
              .as('settings.security.passkeys.browser_url')
            router
              .delete('/settings/security/passkeys/:id', [
                settings.SecuritySettings,
                'destroyPasskey',
              ])
              .as('settings.security.passkeys.destroy')
              .where('id', router.matchers.uuid())
            router
              .delete('/settings/security/devices/:id', [settings.SecuritySettings, 'revokeDevice'])
              .as('settings.security.devices.destroy')
              .where('id', router.matchers.uuid())
            router
              .post('/settings/security/devices/revoke-others', [
                settings.SecuritySettings,
                'revokeOtherDevices',
              ])
              .as('settings.security.devices.revoke_others')
            router
              .put('/settings/security/screen-control', [
                settings.SecuritySettings,
                'updateScreenControl',
              ])
              .as('settings.security.screen_control.update')
            router
              .get('/settings/security/vault-key/export', [
                settings.SecuritySettings,
                'exportVaultKey',
              ])
              .as('settings.security.vault_key.export')
              .use(vaultKeyLimiter)
            router
              .post('/settings/security/vault-key/rotate', [
                settings.SecuritySettings,
                'rotateVaultKey',
              ])
              .as('settings.security.vault_key.rotate')
              .use(vaultKeyLimiter)
            router
              .get('/settings/assistant', [settings.Preferences, 'showAssistant'])
              .as('settings.assistant.show')
            router
              .patch('/settings/assistant', [settings.Preferences, 'updateAssistant'])
              .as('settings.assistant.update')
            router
              .post('/settings/assistant/welcome', [settings.Welcome, 'store'])
              .as('settings.assistant.welcome.store')
              .use(assistantMessageLimiter)
            router
              .post('/settings/assistant/welcome/drafts/:id', [settings.Welcome, 'saveDraft'])
              .as('settings.assistant.welcome.saveDraft')
              .where('id', router.matchers.uuid())
            router
              .get('/settings/assistant/documents', [settings.AssistantDocuments, 'index'])
              .as('settings.assistant.documents.index')
            router
              .put('/settings/assistant/documents/:kind', [settings.AssistantDocuments, 'update'])
              .as('settings.assistant.documents.update')
            router
              .get('/settings/assistant/documents/:kind/versions', [
                settings.AssistantDocuments,
                'versions',
              ])
              .as('settings.assistant.documents.versions')
            router
              .post('/settings/assistant/documents/:kind/versions/:id/restore', [
                settings.AssistantDocuments,
                'restore',
              ])
              .as('settings.assistant.documents.restore')
              .where('id', router.matchers.uuid())
            router
              .get('/settings/appearance', [settings.Preferences, 'showAppearance'])
              .as('settings.appearance.show')
            router
              .patch('/settings/appearance', [settings.Preferences, 'updateAppearance'])
              .as('settings.appearance.update')
            router
              .get('/settings/approvals', [settings.StandingApprovals, 'index'])
              .as('settings.approvals.index')
            router
              .post('/settings/approvals', [settings.StandingApprovals, 'store'])
              .as('settings.approvals.store')
            router
              .delete('/settings/approvals/:id', [settings.StandingApprovals, 'destroy'])
              .as('settings.approvals.destroy')
              .where('id', router.matchers.uuid())
            router
              .get('/settings/secrets', [settings.Secrets, 'index'])
              .as('settings.secrets.index')
            router
              .post('/settings/secrets', [settings.Secrets, 'store'])
              .as('settings.secrets.store')
            router
              .patch('/settings/secrets/:id', [settings.Secrets, 'update'])
              .as('settings.secrets.update')
              .where('id', router.matchers.uuid())
            router
              .delete('/settings/secrets/:id', [settings.Secrets, 'destroy'])
              .as('settings.secrets.destroy')
              .where('id', router.matchers.uuid())
            router
              .get('/settings/privacy', [settings.PrivacySettings, 'show'])
              .as('settings.privacy.show')
            router
              .patch('/settings/privacy/auto-memory', [
                settings.PrivacySettings,
                'updateAutoMemory',
              ])
              .as('settings.privacy.auto_memory')
            router
              .patch('/settings/privacy/retention', [settings.PrivacySettings, 'updateRetention'])
              .as('settings.privacy.retention')
            router
              .post('/settings/privacy/export', [settings.PrivacySettings, 'requestExport'])
              .as('settings.privacy.export.store')
            router
              .get('/settings/privacy/export/download', [
                settings.PrivacySettings,
                'downloadExport',
              ])
              .as('settings.privacy.export.show')
            router
              .get('/settings/channels', [settings.ChannelSettings, 'show'])
              .as('settings.channels.show')
            router
              .post('/settings/channels/telegram/link-code', [
                settings.ChannelSettings,
                'createLinkCode',
              ])
              .as('settings.channels.link_code')
            router
              .delete('/settings/channels/telegram/:id', [settings.ChannelSettings, 'destroy'])
              .as('settings.channels.destroy')
              .where('id', router.matchers.uuid())
          })
          .use(middleware.apiAccountState())
      })
      .use(middleware.apiAuth())
  })
  .prefix(API_PREFIX)
  .as('api.v1')
