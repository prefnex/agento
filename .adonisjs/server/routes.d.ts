import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

export type ScannedRoutes = {
  ALL: {
    'event_stream': { paramsTuple?: []; params?: {} }
    'subscribe': { paramsTuple?: []; params?: {} }
    'unsubscribe': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'health': { paramsTuple?: []; params?: {} }
    'telegram.webhook': { paramsTuple?: []; params?: {} }
    'locale.store': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'email_change.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'new_account.store': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'session.store': { paramsTuple?: []; params?: {} }
    'two_factor.challenge': { paramsTuple?: []; params?: {} }
    'two_factor.verify': { paramsTuple?: []; params?: {} }
    'login.passkey.options': { paramsTuple?: []; params?: {} }
    'login.passkey.verify': { paramsTuple?: []; params?: {} }
    'password_reset.forgot': { paramsTuple?: []; params?: {} }
    'password_reset.send': { paramsTuple?: []; params?: {} }
    'password_reset.edit': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'password_reset.update': { paramsTuple?: []; params?: {} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'chats.index': { paramsTuple?: []; params?: {} }
    'chats.store': { paramsTuple?: []; params?: {} }
    'chats.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.messages.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.thinking.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.voice.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.files.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.index': { paramsTuple?: []; params?: {} }
    'tasks.ideas.index': { paramsTuple?: []; params?: {} }
    'tasks.ideas.refresh': { paramsTuple?: []; params?: {} }
    'tasks.ideas.start': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.ideas.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.ideas.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'feed.index': { paramsTuple?: []; params?: {} }
    'feed.save': { paramsTuple?: []; params?: {} }
    'feed.refresh': { paramsTuple?: []; params?: {} }
    'feed.setStatus': { paramsTuple?: []; params?: {} }
    'feed.discuss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.goals.store': { paramsTuple?: []; params?: {} }
    'tasks.goals.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.requestApproval': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.index': { paramsTuple?: []; params?: {} }
    'schedule.reminders.store': { paramsTuple?: []; params?: {} }
    'schedule.reminders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.reminders.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.reminders.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.monitors.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.monitors.extend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.digest.save': { paramsTuple?: []; params?: {} }
    'schedule.suggestions.accept': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.suggestions.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.index': { paramsTuple?: []; params?: {} }
    'memory.importShow': { paramsTuple?: []; params?: {} }
    'memory.importStore': { paramsTuple?: []; params?: {} }
    'memory.importReview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.importSelect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.importCancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.autoMemory': { paramsTuple?: []; params?: {} }
    'memory.confirmPending': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.dismissPending': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.index': { paramsTuple?: []; params?: {} }
    'vault.files.store': { paramsTuple?: []; params?: {} }
    'vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.rename': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.trash': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.store': { paramsTuple?: []; params?: {} }
    'vault.folders.rename': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.locations.store': { paramsTuple?: []; params?: {} }
    'vault.locations.default': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.locations.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.transfer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.transfers.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.understandRetry': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.deepSearch.update': { paramsTuple?: []; params?: {} }
    'vault.downloadAll.store': { paramsTuple?: []; params?: {} }
    'vault.downloadAll.consume': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'spaces.index': { paramsTuple?: []; params?: {} }
    'spaces.store': { paramsTuple?: []; params?: {} }
    'spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.items.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.items.remove': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.chats.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.index': { paramsTuple?: []; params?: {} }
    'connections.oauth.callback': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'connections.accessLevel.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.permissions.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.permissions.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.connectors.show': { paramsTuple?: []; params?: {} }
    'admin.connectors.credentials.update': { paramsTuple?: []; params?: {} }
    'admin.connectors.credentials.clear': { paramsTuple?: []; params?: {} }
    'admin.connectors.enabled.update': { paramsTuple?: []; params?: {} }
    'admin.connectors.limits.update': { paramsTuple?: []; params?: {} }
    'vault.supportOpen.store': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.show': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.primary.update': { paramsTuple?: []; params?: {} }
    'admin.accounts.show': { paramsTuple?: []; params?: {} }
    'admin.accounts.store': { paramsTuple?: []; params?: {} }
    'admin.accounts.suspend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.accounts.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.storageBackends.limits.update': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.store': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.goalCategories.show': { paramsTuple?: []; params?: {} }
    'admin.goalCategories.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetItem': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetTopic': { paramsTuple?: []; params?: {} }
    'privacy.forgetConversation': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetFile': { paramsTuple?: []; params?: {} }
    'privacy.forgetEverything': { paramsTuple?: []; params?: {} }
    'privacy.forgetPreview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetConfirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetCancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'terms.accept.store': { paramsTuple?: []; params?: {} }
    'email_verification.resend': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'settings.account.update': { paramsTuple?: []; params?: {} }
    'settings.account.pause': { paramsTuple?: []; params?: {} }
    'settings.account.resume': { paramsTuple?: []; params?: {} }
    'settings.account.close': { paramsTuple?: []; params?: {} }
    'settings.channels.show': { paramsTuple?: []; params?: {} }
    'settings.channels.telegram.linkCode': { paramsTuple?: []; params?: {} }
    'settings.channels.telegram.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'account.closed.show': { paramsTuple?: []; params?: {} }
    'account.closed.reopen': { paramsTuple?: []; params?: {} }
    'settings.reauth.store': { paramsTuple?: []; params?: {} }
    'settings.security.show': { paramsTuple?: []; params?: {} }
    'settings.security.password.update': { paramsTuple?: []; params?: {} }
    'settings.account.email.request': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.setup': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.confirm': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.recoveryCodes': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.destroy': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.options': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.store': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.security.devices.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.security.devices.revokeOthers': { paramsTuple?: []; params?: {} }
    'settings.security.vaultKey.export': { paramsTuple?: []; params?: {} }
    'settings.security.vaultKey.rotate': { paramsTuple?: []; params?: {} }
    'settings.reauth.passkey.options': { paramsTuple?: []; params?: {} }
    'settings.reauth.passkey.verify': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
    'admin.instance.general.update': { paramsTuple?: []; params?: {} }
    'admin.instance.registration.update': { paramsTuple?: []; params?: {} }
    'admin.instance.legal.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.test': { paramsTuple?: []; params?: {} }
    'admin.instance.security.update': { paramsTuple?: []; params?: {} }
    'admin.instance.lifecycle.update': { paramsTuple?: []; params?: {} }
    'admin.instance.retentionOptions.update': { paramsTuple?: []; params?: {} }
    'admin.instance.dataExport.update': { paramsTuple?: []; params?: {} }
    'admin.instance.taskCaps.update': { paramsTuple?: []; params?: {} }
    'admin.channels.show': { paramsTuple?: []; params?: {} }
    'admin.channels.connect': { paramsTuple?: []; params?: {} }
    'admin.channels.test': { paramsTuple?: []; params?: {} }
    'admin.channels.rotateSecret': { paramsTuple?: []; params?: {} }
    'admin.channels.reregister': { paramsTuple?: []; params?: {} }
    'admin.channels.disconnect': { paramsTuple?: []; params?: {} }
    'settings.system.show': { paramsTuple?: []; params?: {} }
    'settings.assistant.show': { paramsTuple?: []; params?: {} }
    'settings.assistant.update': { paramsTuple?: []; params?: {} }
    'assistant.welcome.store': { paramsTuple?: []; params?: {} }
    'assistant.welcome.saveDraft': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'assistant.files.show': { paramsTuple: [ParamValue]; params: {'file': ParamValue} }
    'assistant.files.updateMemory': { paramsTuple?: []; params?: {} }
    'assistant.files.update': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'assistant.files.restore': { paramsTuple: [ParamValue,ParamValue]; params: {'kind': ParamValue,'id': ParamValue} }
    'settings.appearance.show': { paramsTuple?: []; params?: {} }
    'settings.appearance.update': { paramsTuple?: []; params?: {} }
    'settings.approvals.show': { paramsTuple?: []; params?: {} }
    'settings.approvals.store': { paramsTuple?: []; params?: {} }
    'settings.approvals.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.secrets.show': { paramsTuple?: []; params?: {} }
    'settings.secrets.store': { paramsTuple?: []; params?: {} }
    'settings.secrets.rotate': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.secrets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.privacy.show': { paramsTuple?: []; params?: {} }
    'settings.privacy.autoMemory.update': { paramsTuple?: []; params?: {} }
    'settings.privacy.retention.update': { paramsTuple?: []; params?: {} }
    'settings.privacy.export.request': { paramsTuple?: []; params?: {} }
    'settings.privacy.export.download': { paramsTuple?: []; params?: {} }
    'settings.privacy.eraseEverything': { paramsTuple?: []; params?: {} }
    'approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'approvals.decide': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'approvals.withdraw': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.appearance.show': { paramsTuple?: []; params?: {} }
    'admin.appearance.update': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.show': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.store': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.defaults.update': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.assistantPresets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.show': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.store': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.chooseFunctionModel': { paramsTuple: [ParamValue]; params: {'function': ParamValue} }
    'admin.aiProviders.chooseVoiceWorker': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.fetchModels': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.addModel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.updateModel': { paramsTuple: [ParamValue,ParamValue]; params: {'id': ParamValue,'modelId': ParamValue} }
    'admin.aiProviders.deleteModel': { paramsTuple: [ParamValue,ParamValue]; params: {'id': ParamValue,'modelId': ParamValue} }
    'extensions.page.show': { paramsTuple: [ParamValue]; params: {'key': ParamValue} }
    'app.authorize': { paramsTuple?: []; params?: {} }
    'connections.oauth.start': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'app.authorize.store': { paramsTuple?: []; params?: {} }
    'api.v1.instance.show': { paramsTuple?: []; params?: {} }
    'api.v1.auth.signup': { paramsTuple?: []; params?: {} }
    'api.v1.auth.login': { paramsTuple?: []; params?: {} }
    'api.v1.auth.login.two_factor': { paramsTuple?: []; params?: {} }
    'api.v1.auth.browser.exchange': { paramsTuple?: []; params?: {} }
    'api.v1.auth.forgot_password': { paramsTuple?: []; params?: {} }
    'api.v1.me.show': { paramsTuple?: []; params?: {} }
    'api.v1.auth.logout': { paramsTuple?: []; params?: {} }
    'api.v1.account.reopen': { paramsTuple?: []; params?: {} }
    'api.v1.auth.verify_email.resend': { paramsTuple?: []; params?: {} }
    'api.v1.auth.reauth': { paramsTuple?: []; params?: {} }
    'api.v1.settings.show': { paramsTuple?: []; params?: {} }
    'api.v1.terms.show': { paramsTuple?: []; params?: {} }
    'api.v1.terms.accept': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.two_factor.setup': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.two_factor.confirm': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.index': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.store': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.sidebar': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.messages.index': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.messages.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.thinking.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.voice.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.files.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.show': { paramsTuple?: []; params?: {} }
    'api.v1.screen_control.session.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.commands.take': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.commands.answer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.live.stream': { paramsTuple?: []; params?: {} }
    'api.v1.live.subscribe': { paramsTuple?: []; params?: {} }
    'api.v1.live.unsubscribe': { paramsTuple?: []; params?: {} }
    'api.v1.approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.approvals.decide': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.approvals.withdraw': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.index': { paramsTuple?: []; params?: {} }
    'api.v1.tasks.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.request_approval': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.goals.store': { paramsTuple?: []; params?: {} }
    'api.v1.goals.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.ideas.index': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.refresh': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.start': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.ideas.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.ideas.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.schedule.index': { paramsTuple?: []; params?: {} }
    'api.v1.reminders.store': { paramsTuple?: []; params?: {} }
    'api.v1.reminders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.reminders.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.reminders.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.monitors.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.monitors.extend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.digest.save': { paramsTuple?: []; params?: {} }
    'api.v1.suggestions.accept': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.suggestions.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.feed.show': { paramsTuple?: []; params?: {} }
    'api.v1.feed.update': { paramsTuple?: []; params?: {} }
    'api.v1.feed.status': { paramsTuple?: []; params?: {} }
    'api.v1.feed.refresh': { paramsTuple?: []; params?: {} }
    'api.v1.feed.items.discuss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.index': { paramsTuple?: []; params?: {} }
    'api.v1.memories.changes': { paramsTuple?: []; params?: {} }
    'api.v1.memories.auto': { paramsTuple?: []; params?: {} }
    'api.v1.memories.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.pending.confirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.pending.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memory_imports.store': { paramsTuple?: []; params?: {} }
    'api.v1.memory_imports.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memory_imports.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memory_imports.select': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.store': { paramsTuple?: []; params?: {} }
    'api.v1.erasures.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.confirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.show': { paramsTuple?: []; params?: {} }
    'api.v1.vault.deep_search': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.transfer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.understand_retry': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.folders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.locations.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.locations.default': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.locations.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.transfers.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.download_all.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.download_all.status': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.vault.download_all.show': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.spaces.index': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.store': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.items.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.items.remove': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.chats.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.index': { paramsTuple?: []; params?: {} }
    'api.v1.connections.browser_url': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'api.v1.connections.access_level': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.permissions.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.permissions.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.account.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.pause': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.resume': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.close': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.email': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.password': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.recovery_codes': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.two_factor.destroy': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.passkeys.browser_url': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.passkeys.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.security.devices.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.security.devices.revoke_others': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.screen_control.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.vault_key.export': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.vault_key.rotate': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.welcome.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.welcome.saveDraft': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.assistant.documents.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.update': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'api.v1.settings.assistant.documents.versions': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'api.v1.settings.assistant.documents.restore': { paramsTuple: [ParamValue,ParamValue]; params: {'kind': ParamValue,'id': ParamValue} }
    'api.v1.settings.appearance.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.appearance.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.approvals.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.approvals.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.approvals.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.secrets.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.secrets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.privacy.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.auto_memory': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.retention': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.export.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.export.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.link_code': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
  GET: {
    'event_stream': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'health': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'email_change.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'two_factor.challenge': { paramsTuple?: []; params?: {} }
    'password_reset.forgot': { paramsTuple?: []; params?: {} }
    'password_reset.edit': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'chats.index': { paramsTuple?: []; params?: {} }
    'chats.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.index': { paramsTuple?: []; params?: {} }
    'tasks.ideas.index': { paramsTuple?: []; params?: {} }
    'feed.index': { paramsTuple?: []; params?: {} }
    'schedule.index': { paramsTuple?: []; params?: {} }
    'memory.index': { paramsTuple?: []; params?: {} }
    'memory.importShow': { paramsTuple?: []; params?: {} }
    'memory.importReview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.index': { paramsTuple?: []; params?: {} }
    'vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.downloadAll.consume': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'spaces.index': { paramsTuple?: []; params?: {} }
    'spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.index': { paramsTuple?: []; params?: {} }
    'connections.oauth.callback': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'admin.connectors.show': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.show': { paramsTuple?: []; params?: {} }
    'admin.accounts.show': { paramsTuple?: []; params?: {} }
    'admin.goalCategories.show': { paramsTuple?: []; params?: {} }
    'privacy.forgetPreview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'settings.channels.show': { paramsTuple?: []; params?: {} }
    'account.closed.show': { paramsTuple?: []; params?: {} }
    'settings.security.show': { paramsTuple?: []; params?: {} }
    'settings.security.vaultKey.export': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
    'admin.channels.show': { paramsTuple?: []; params?: {} }
    'settings.system.show': { paramsTuple?: []; params?: {} }
    'settings.assistant.show': { paramsTuple?: []; params?: {} }
    'assistant.files.show': { paramsTuple: [ParamValue]; params: {'file': ParamValue} }
    'settings.appearance.show': { paramsTuple?: []; params?: {} }
    'settings.approvals.show': { paramsTuple?: []; params?: {} }
    'settings.secrets.show': { paramsTuple?: []; params?: {} }
    'settings.privacy.show': { paramsTuple?: []; params?: {} }
    'settings.privacy.export.download': { paramsTuple?: []; params?: {} }
    'approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.appearance.show': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.show': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.show': { paramsTuple?: []; params?: {} }
    'extensions.page.show': { paramsTuple: [ParamValue]; params: {'key': ParamValue} }
    'app.authorize': { paramsTuple?: []; params?: {} }
    'connections.oauth.start': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'api.v1.instance.show': { paramsTuple?: []; params?: {} }
    'api.v1.me.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.show': { paramsTuple?: []; params?: {} }
    'api.v1.terms.show': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.index': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.sidebar': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.messages.index': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.show': { paramsTuple?: []; params?: {} }
    'api.v1.live.stream': { paramsTuple?: []; params?: {} }
    'api.v1.approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.index': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.index': { paramsTuple?: []; params?: {} }
    'api.v1.schedule.index': { paramsTuple?: []; params?: {} }
    'api.v1.feed.show': { paramsTuple?: []; params?: {} }
    'api.v1.memories.index': { paramsTuple?: []; params?: {} }
    'api.v1.memory_imports.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.show': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.download_all.status': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.vault.download_all.show': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.spaces.index': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.vault_key.export': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.versions': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'api.v1.settings.appearance.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.approvals.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.export.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.show': { paramsTuple?: []; params?: {} }
  }
  HEAD: {
    'event_stream': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'health': { paramsTuple?: []; params?: {} }
    'email_verification.notice': { paramsTuple?: []; params?: {} }
    'email_verification.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'email_change.confirm': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'new_account.create': { paramsTuple?: []; params?: {} }
    'session.create': { paramsTuple?: []; params?: {} }
    'two_factor.challenge': { paramsTuple?: []; params?: {} }
    'password_reset.forgot': { paramsTuple?: []; params?: {} }
    'password_reset.edit': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'dashboard': { paramsTuple?: []; params?: {} }
    'chats.index': { paramsTuple?: []; params?: {} }
    'chats.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.index': { paramsTuple?: []; params?: {} }
    'tasks.ideas.index': { paramsTuple?: []; params?: {} }
    'feed.index': { paramsTuple?: []; params?: {} }
    'schedule.index': { paramsTuple?: []; params?: {} }
    'memory.index': { paramsTuple?: []; params?: {} }
    'memory.importShow': { paramsTuple?: []; params?: {} }
    'memory.importReview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.index': { paramsTuple?: []; params?: {} }
    'vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.downloadAll.consume': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'spaces.index': { paramsTuple?: []; params?: {} }
    'spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.index': { paramsTuple?: []; params?: {} }
    'connections.oauth.callback': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'admin.connectors.show': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.show': { paramsTuple?: []; params?: {} }
    'admin.accounts.show': { paramsTuple?: []; params?: {} }
    'admin.goalCategories.show': { paramsTuple?: []; params?: {} }
    'privacy.forgetPreview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'terms.accept.show': { paramsTuple?: []; params?: {} }
    'settings.account.show': { paramsTuple?: []; params?: {} }
    'settings.channels.show': { paramsTuple?: []; params?: {} }
    'account.closed.show': { paramsTuple?: []; params?: {} }
    'settings.security.show': { paramsTuple?: []; params?: {} }
    'settings.security.vaultKey.export': { paramsTuple?: []; params?: {} }
    'admin': { paramsTuple?: []; params?: {} }
    'admin.instance.show': { paramsTuple?: []; params?: {} }
    'admin.channels.show': { paramsTuple?: []; params?: {} }
    'settings.system.show': { paramsTuple?: []; params?: {} }
    'settings.assistant.show': { paramsTuple?: []; params?: {} }
    'assistant.files.show': { paramsTuple: [ParamValue]; params: {'file': ParamValue} }
    'settings.appearance.show': { paramsTuple?: []; params?: {} }
    'settings.approvals.show': { paramsTuple?: []; params?: {} }
    'settings.secrets.show': { paramsTuple?: []; params?: {} }
    'settings.privacy.show': { paramsTuple?: []; params?: {} }
    'settings.privacy.export.download': { paramsTuple?: []; params?: {} }
    'approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.appearance.show': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.show': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.show': { paramsTuple?: []; params?: {} }
    'extensions.page.show': { paramsTuple: [ParamValue]; params: {'key': ParamValue} }
    'app.authorize': { paramsTuple?: []; params?: {} }
    'connections.oauth.start': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'api.v1.instance.show': { paramsTuple?: []; params?: {} }
    'api.v1.me.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.show': { paramsTuple?: []; params?: {} }
    'api.v1.terms.show': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.index': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.sidebar': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.messages.index': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.show': { paramsTuple?: []; params?: {} }
    'api.v1.live.stream': { paramsTuple?: []; params?: {} }
    'api.v1.approvals.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.index': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.index': { paramsTuple?: []; params?: {} }
    'api.v1.schedule.index': { paramsTuple?: []; params?: {} }
    'api.v1.feed.show': { paramsTuple?: []; params?: {} }
    'api.v1.memories.index': { paramsTuple?: []; params?: {} }
    'api.v1.memory_imports.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.show': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.download': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.preview': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.download_all.status': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.vault.download_all.show': { paramsTuple: [ParamValue]; params: {'token': ParamValue} }
    'api.v1.spaces.index': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.vault_key.export': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.versions': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'api.v1.settings.appearance.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.approvals.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.index': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.export.show': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.show': { paramsTuple?: []; params?: {} }
  }
  POST: {
    'subscribe': { paramsTuple?: []; params?: {} }
    'unsubscribe': { paramsTuple?: []; params?: {} }
    'telegram.webhook': { paramsTuple?: []; params?: {} }
    'locale.store': { paramsTuple?: []; params?: {} }
    'new_account.store': { paramsTuple?: []; params?: {} }
    'session.store': { paramsTuple?: []; params?: {} }
    'two_factor.verify': { paramsTuple?: []; params?: {} }
    'login.passkey.options': { paramsTuple?: []; params?: {} }
    'login.passkey.verify': { paramsTuple?: []; params?: {} }
    'password_reset.send': { paramsTuple?: []; params?: {} }
    'password_reset.update': { paramsTuple?: []; params?: {} }
    'chats.store': { paramsTuple?: []; params?: {} }
    'chats.messages.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.voice.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'chats.files.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.ideas.refresh': { paramsTuple?: []; params?: {} }
    'tasks.ideas.start': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.ideas.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.ideas.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'feed.save': { paramsTuple?: []; params?: {} }
    'feed.refresh': { paramsTuple?: []; params?: {} }
    'feed.setStatus': { paramsTuple?: []; params?: {} }
    'feed.discuss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.goals.store': { paramsTuple?: []; params?: {} }
    'tasks.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.requestApproval': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'tasks.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.reminders.store': { paramsTuple?: []; params?: {} }
    'schedule.reminders.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.reminders.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.monitors.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.monitors.extend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.digest.save': { paramsTuple?: []; params?: {} }
    'schedule.suggestions.accept': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.suggestions.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.importStore': { paramsTuple?: []; params?: {} }
    'memory.importSelect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.store': { paramsTuple?: []; params?: {} }
    'vault.files.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.store': { paramsTuple?: []; params?: {} }
    'vault.locations.store': { paramsTuple?: []; params?: {} }
    'vault.locations.default': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.locations.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.transfer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.transfers.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.understandRetry': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.downloadAll.store': { paramsTuple?: []; params?: {} }
    'spaces.store': { paramsTuple?: []; params?: {} }
    'spaces.items.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.items.remove': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.chats.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.permissions.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.connectors.credentials.clear': { paramsTuple?: []; params?: {} }
    'vault.supportOpen.store': { paramsTuple?: []; params?: {} }
    'admin.accounts.store': { paramsTuple?: []; params?: {} }
    'admin.accounts.suspend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.accounts.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.storageBackends.store': { paramsTuple?: []; params?: {} }
    'privacy.forgetItem': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetTopic': { paramsTuple?: []; params?: {} }
    'privacy.forgetConversation': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetFile': { paramsTuple?: []; params?: {} }
    'privacy.forgetEverything': { paramsTuple?: []; params?: {} }
    'privacy.forgetConfirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'privacy.forgetCancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'terms.accept.store': { paramsTuple?: []; params?: {} }
    'email_verification.resend': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
    'settings.account.pause': { paramsTuple?: []; params?: {} }
    'settings.account.resume': { paramsTuple?: []; params?: {} }
    'settings.account.close': { paramsTuple?: []; params?: {} }
    'settings.channels.telegram.linkCode': { paramsTuple?: []; params?: {} }
    'account.closed.reopen': { paramsTuple?: []; params?: {} }
    'settings.reauth.store': { paramsTuple?: []; params?: {} }
    'settings.security.password.update': { paramsTuple?: []; params?: {} }
    'settings.account.email.request': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.setup': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.confirm': { paramsTuple?: []; params?: {} }
    'settings.security.twoFactor.recoveryCodes': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.options': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.store': { paramsTuple?: []; params?: {} }
    'settings.security.devices.revokeOthers': { paramsTuple?: []; params?: {} }
    'settings.security.vaultKey.rotate': { paramsTuple?: []; params?: {} }
    'settings.reauth.passkey.options': { paramsTuple?: []; params?: {} }
    'settings.reauth.passkey.verify': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.test': { paramsTuple?: []; params?: {} }
    'admin.channels.connect': { paramsTuple?: []; params?: {} }
    'admin.channels.test': { paramsTuple?: []; params?: {} }
    'admin.channels.rotateSecret': { paramsTuple?: []; params?: {} }
    'admin.channels.reregister': { paramsTuple?: []; params?: {} }
    'admin.channels.disconnect': { paramsTuple?: []; params?: {} }
    'assistant.welcome.store': { paramsTuple?: []; params?: {} }
    'assistant.welcome.saveDraft': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'assistant.files.restore': { paramsTuple: [ParamValue,ParamValue]; params: {'kind': ParamValue,'id': ParamValue} }
    'settings.approvals.store': { paramsTuple?: []; params?: {} }
    'settings.secrets.store': { paramsTuple?: []; params?: {} }
    'settings.privacy.export.request': { paramsTuple?: []; params?: {} }
    'settings.privacy.eraseEverything': { paramsTuple?: []; params?: {} }
    'approvals.decide': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'approvals.withdraw': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.assistantPresets.store': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.store': { paramsTuple?: []; params?: {} }
    'admin.aiProviders.fetchModels': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.addModel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'app.authorize.store': { paramsTuple?: []; params?: {} }
    'api.v1.auth.signup': { paramsTuple?: []; params?: {} }
    'api.v1.auth.login': { paramsTuple?: []; params?: {} }
    'api.v1.auth.login.two_factor': { paramsTuple?: []; params?: {} }
    'api.v1.auth.browser.exchange': { paramsTuple?: []; params?: {} }
    'api.v1.auth.forgot_password': { paramsTuple?: []; params?: {} }
    'api.v1.auth.logout': { paramsTuple?: []; params?: {} }
    'api.v1.account.reopen': { paramsTuple?: []; params?: {} }
    'api.v1.auth.verify_email.resend': { paramsTuple?: []; params?: {} }
    'api.v1.auth.reauth': { paramsTuple?: []; params?: {} }
    'api.v1.terms.accept': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.two_factor.setup': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.two_factor.confirm': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.store': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.messages.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.voice.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.conversations.files.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.session.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.commands.take': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.screen_control.commands.answer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.live.subscribe': { paramsTuple?: []; params?: {} }
    'api.v1.live.unsubscribe': { paramsTuple?: []; params?: {} }
    'api.v1.approvals.decide': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.approvals.withdraw': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.pause': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.tasks.request_approval': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.goals.store': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.refresh': { paramsTuple?: []; params?: {} }
    'api.v1.ideas.start': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.ideas.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.ideas.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.reminders.store': { paramsTuple?: []; params?: {} }
    'api.v1.reminders.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.reminders.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.monitors.stop': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.monitors.extend': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.digest.save': { paramsTuple?: []; params?: {} }
    'api.v1.suggestions.accept': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.suggestions.dismiss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.feed.status': { paramsTuple?: []; params?: {} }
    'api.v1.feed.refresh': { paramsTuple?: []; params?: {} }
    'api.v1.feed.items.discuss': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.changes': { paramsTuple?: []; params?: {} }
    'api.v1.memory_imports.store': { paramsTuple?: []; params?: {} }
    'api.v1.memory_imports.select': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.store': { paramsTuple?: []; params?: {} }
    'api.v1.erasures.confirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.erasures.cancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.restore': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.transfer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.understand_retry': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.folders.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.locations.store': { paramsTuple?: []; params?: {} }
    'api.v1.vault.locations.default': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.locations.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.transfers.resume': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.download_all.store': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.store': { paramsTuple?: []; params?: {} }
    'api.v1.spaces.items.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.items.remove': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.chats.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.browser_url': { paramsTuple: [ParamValue]; params: {'connector': ParamValue} }
    'api.v1.connections.disconnect': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.permissions.store': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.account.pause': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.resume': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.close': { paramsTuple?: []; params?: {} }
    'api.v1.settings.account.email': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.password': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.recovery_codes': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.passkeys.browser_url': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.devices.revoke_others': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.vault_key.rotate': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.welcome.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.welcome.saveDraft': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.assistant.documents.restore': { paramsTuple: [ParamValue,ParamValue]; params: {'kind': ParamValue,'id': ParamValue} }
    'api.v1.settings.approvals.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.export.store': { paramsTuple?: []; params?: {} }
    'api.v1.settings.channels.link_code': { paramsTuple?: []; params?: {} }
  }
  PUT: {
    'chats.thinking.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'assistant.files.updateMemory': { paramsTuple?: []; params?: {} }
    'assistant.files.update': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
    'admin.aiProviders.chooseFunctionModel': { paramsTuple: [ParamValue]; params: {'function': ParamValue} }
    'admin.aiProviders.chooseVoiceWorker': { paramsTuple?: []; params?: {} }
    'api.v1.conversations.thinking.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.feed.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.screen_control.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.documents.update': { paramsTuple: [ParamValue]; params: {'kind': ParamValue} }
  }
  PATCH: {
    'tasks.goals.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'schedule.reminders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.autoMemory': { paramsTuple?: []; params?: {} }
    'memory.confirmPending': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.rename': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.rename': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.move': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.deepSearch.update': { paramsTuple?: []; params?: {} }
    'spaces.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.accessLevel.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.connectors.credentials.update': { paramsTuple?: []; params?: {} }
    'admin.connectors.enabled.update': { paramsTuple?: []; params?: {} }
    'admin.connectors.limits.update': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.primary.update': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.limits.update': { paramsTuple?: []; params?: {} }
    'admin.storageBackends.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.goalCategories.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.account.update': { paramsTuple?: []; params?: {} }
    'admin.instance.general.update': { paramsTuple?: []; params?: {} }
    'admin.instance.registration.update': { paramsTuple?: []; params?: {} }
    'admin.instance.legal.update': { paramsTuple?: []; params?: {} }
    'admin.instance.mail.update': { paramsTuple?: []; params?: {} }
    'admin.instance.security.update': { paramsTuple?: []; params?: {} }
    'admin.instance.lifecycle.update': { paramsTuple?: []; params?: {} }
    'admin.instance.retentionOptions.update': { paramsTuple?: []; params?: {} }
    'admin.instance.dataExport.update': { paramsTuple?: []; params?: {} }
    'admin.instance.taskCaps.update': { paramsTuple?: []; params?: {} }
    'settings.assistant.update': { paramsTuple?: []; params?: {} }
    'settings.appearance.update': { paramsTuple?: []; params?: {} }
    'settings.secrets.rotate': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.privacy.autoMemory.update': { paramsTuple?: []; params?: {} }
    'settings.privacy.retention.update': { paramsTuple?: []; params?: {} }
    'admin.appearance.update': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.defaults.update': { paramsTuple?: []; params?: {} }
    'admin.assistantPresets.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.updateModel': { paramsTuple: [ParamValue,ParamValue]; params: {'id': ParamValue,'modelId': ParamValue} }
    'api.v1.goals.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.reminders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.auto': { paramsTuple?: []; params?: {} }
    'api.v1.memories.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.pending.confirm': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.deep_search': { paramsTuple?: []; params?: {} }
    'api.v1.vault.files.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.access_level': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.account.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.assistant.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.appearance.update': { paramsTuple?: []; params?: {} }
    'api.v1.settings.secrets.update': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.privacy.auto_memory': { paramsTuple?: []; params?: {} }
    'api.v1.settings.privacy.retention': { paramsTuple?: []; params?: {} }
  }
  DELETE: {
    'memory.importCancel': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.dismissPending': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'memory.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.files.trash': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'vault.folders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'spaces.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'connections.permissions.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.channels.telegram.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.security.twoFactor.destroy': { paramsTuple?: []; params?: {} }
    'settings.security.passkeys.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.security.devices.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.approvals.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'settings.secrets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.assistantPresets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'admin.aiProviders.deleteModel': { paramsTuple: [ParamValue,ParamValue]; params: {'id': ParamValue,'modelId': ParamValue} }
    'api.v1.memories.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memories.pending.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.memory_imports.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.files.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.vault.folders.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.spaces.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.connections.permissions.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.security.two_factor.destroy': { paramsTuple?: []; params?: {} }
    'api.v1.settings.security.passkeys.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.security.devices.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.approvals.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.secrets.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'api.v1.settings.channels.destroy': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
}
declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends ScannedRoutes {}
}