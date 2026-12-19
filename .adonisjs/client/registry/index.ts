/* eslint-disable prettier/prettier */
import type { AdonisEndpoint } from '@tuyau/core/types'
import type { Registry } from './schema.d.ts'
import type { ApiDefinition } from './tree.d.ts'

export type { Route, Path } from './schema.d.ts'

const placeholder: any = {}

const routes = {
  'home': {
    methods: ["GET","HEAD"],
    pattern: '/',
    tokens: [[0,"/"]],
    types: placeholder as Registry['home']['types'],
  },
  'telegram.webhook': {
    methods: ["POST"],
    pattern: '/telegram/webhook',
    tokens: [[0,"telegram"],[0,"webhook"]],
    types: placeholder as Registry['telegram.webhook']['types'],
  },
  'locale.store': {
    methods: ["POST"],
    pattern: '/locale',
    tokens: [[0,"locale"]],
    types: placeholder as Registry['locale.store']['types'],
  },
  'email_verification.notice': {
    methods: ["GET","HEAD"],
    pattern: '/verify-email',
    tokens: [[0,"verify-email"]],
    types: placeholder as Registry['email_verification.notice']['types'],
  },
  'email_verification.confirm': {
    methods: ["GET","HEAD"],
    pattern: '/verify-email/confirm/:token',
    tokens: [[0,"verify-email"],[0,"confirm"],[1,"token"]],
    types: placeholder as Registry['email_verification.confirm']['types'],
  },
  'email_change.confirm': {
    methods: ["GET","HEAD"],
    pattern: '/confirm-email-change/:token',
    tokens: [[0,"confirm-email-change"],[1,"token"]],
    types: placeholder as Registry['email_change.confirm']['types'],
  },
  'new_account.create': {
    methods: ["GET","HEAD"],
    pattern: '/signup',
    tokens: [[0,"signup"]],
    types: placeholder as Registry['new_account.create']['types'],
  },
  'new_account.store': {
    methods: ["POST"],
    pattern: '/signup',
    tokens: [[0,"signup"]],
    types: placeholder as Registry['new_account.store']['types'],
  },
  'session.create': {
    methods: ["GET","HEAD"],
    pattern: '/login',
    tokens: [[0,"login"]],
    types: placeholder as Registry['session.create']['types'],
  },
  'session.store': {
    methods: ["POST"],
    pattern: '/login',
    tokens: [[0,"login"]],
    types: placeholder as Registry['session.store']['types'],
  },
  'two_factor.challenge': {
    methods: ["GET","HEAD"],
    pattern: '/login/2fa',
    tokens: [[0,"login"],[0,"2fa"]],
    types: placeholder as Registry['two_factor.challenge']['types'],
  },
  'two_factor.verify': {
    methods: ["POST"],
    pattern: '/login/2fa',
    tokens: [[0,"login"],[0,"2fa"]],
    types: placeholder as Registry['two_factor.verify']['types'],
  },
  'login.passkey.options': {
    methods: ["POST"],
    pattern: '/login/passkey/options',
    tokens: [[0,"login"],[0,"passkey"],[0,"options"]],
    types: placeholder as Registry['login.passkey.options']['types'],
  },
  'login.passkey.verify': {
    methods: ["POST"],
    pattern: '/login/passkey/verify',
    tokens: [[0,"login"],[0,"passkey"],[0,"verify"]],
    types: placeholder as Registry['login.passkey.verify']['types'],
  },
  'password_reset.forgot': {
    methods: ["GET","HEAD"],
    pattern: '/forgot-password',
    tokens: [[0,"forgot-password"]],
    types: placeholder as Registry['password_reset.forgot']['types'],
  },
  'password_reset.send': {
    methods: ["POST"],
    pattern: '/forgot-password',
    tokens: [[0,"forgot-password"]],
    types: placeholder as Registry['password_reset.send']['types'],
  },
  'password_reset.edit': {
    methods: ["GET","HEAD"],
    pattern: '/reset-password/:token',
    tokens: [[0,"reset-password"],[1,"token"]],
    types: placeholder as Registry['password_reset.edit']['types'],
  },
  'password_reset.update': {
    methods: ["POST"],
    pattern: '/reset-password',
    tokens: [[0,"reset-password"]],
    types: placeholder as Registry['password_reset.update']['types'],
  },
  'dashboard': {
    methods: ["GET","HEAD"],
    pattern: '/dashboard',
    tokens: [[0,"dashboard"]],
    types: placeholder as Registry['dashboard']['types'],
  },
  'chats.index': {
    methods: ["GET","HEAD"],
    pattern: '/chats',
    tokens: [[0,"chats"]],
    types: placeholder as Registry['chats.index']['types'],
  },
  'chats.show': {
    methods: ["GET","HEAD"],
    pattern: '/chats/:id',
    tokens: [[0,"chats"],[1,"id"]],
    types: placeholder as Registry['chats.show']['types'],
  },
  'memory.index': {
    methods: ["GET","HEAD"],
    pattern: '/memory',
    tokens: [[0,"memory"]],
    types: placeholder as Registry['memory.index']['types'],
  },
  'memory.autoMemory': {
    methods: ["PATCH"],
    pattern: '/memory/auto-memory',
    tokens: [[0,"memory"],[0,"auto-memory"]],
    types: placeholder as Registry['memory.autoMemory']['types'],
  },
  'memory.update': {
    methods: ["PATCH"],
    pattern: '/memory/:id',
    tokens: [[0,"memory"],[1,"id"]],
    types: placeholder as Registry['memory.update']['types'],
  },
  'memory.destroy': {
    methods: ["DELETE"],
    pattern: '/memory/:id',
    tokens: [[0,"memory"],[1,"id"]],
    types: placeholder as Registry['memory.destroy']['types'],
  },
  'terms.accept.show': {
    methods: ["GET","HEAD"],
    pattern: '/terms/accept',
    tokens: [[0,"terms"],[0,"accept"]],
    types: placeholder as Registry['terms.accept.show']['types'],
  },
  'terms.accept.store': {
    methods: ["POST"],
    pattern: '/terms/accept',
    tokens: [[0,"terms"],[0,"accept"]],
    types: placeholder as Registry['terms.accept.store']['types'],
  },
  'email_verification.resend': {
    methods: ["POST"],
    pattern: '/verify-email/resend',
    tokens: [[0,"verify-email"],[0,"resend"]],
    types: placeholder as Registry['email_verification.resend']['types'],
  },
  'session.destroy': {
    methods: ["POST"],
    pattern: '/logout',
    tokens: [[0,"logout"]],
    types: placeholder as Registry['session.destroy']['types'],
  },
  'settings.account.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/account',
    tokens: [[0,"settings"],[0,"account"]],
    types: placeholder as Registry['settings.account.show']['types'],
  },
  'settings.account.update': {
    methods: ["PATCH"],
    pattern: '/settings/account',
    tokens: [[0,"settings"],[0,"account"]],
    types: placeholder as Registry['settings.account.update']['types'],
  },
  'settings.account.pause': {
    methods: ["POST"],
    pattern: '/settings/account/pause',
    tokens: [[0,"settings"],[0,"account"],[0,"pause"]],
    types: placeholder as Registry['settings.account.pause']['types'],
  },
  'settings.account.resume': {
    methods: ["POST"],
    pattern: '/settings/account/resume',
    tokens: [[0,"settings"],[0,"account"],[0,"resume"]],
    types: placeholder as Registry['settings.account.resume']['types'],
  },
  'settings.account.close': {
    methods: ["POST"],
    pattern: '/settings/account/close',
    tokens: [[0,"settings"],[0,"account"],[0,"close"]],
    types: placeholder as Registry['settings.account.close']['types'],
  },
  'settings.channels.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/channels',
    tokens: [[0,"settings"],[0,"channels"]],
    types: placeholder as Registry['settings.channels.show']['types'],
  },
  'settings.channels.telegram.linkCode': {
    methods: ["POST"],
    pattern: '/settings/channels/telegram/link-code',
    tokens: [[0,"settings"],[0,"channels"],[0,"telegram"],[0,"link-code"]],
    types: placeholder as Registry['settings.channels.telegram.linkCode']['types'],
  },
  'settings.channels.telegram.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/channels/telegram/:id',
    tokens: [[0,"settings"],[0,"channels"],[0,"telegram"],[1,"id"]],
    types: placeholder as Registry['settings.channels.telegram.destroy']['types'],
  },
  'account.closed.show': {
    methods: ["GET","HEAD"],
    pattern: '/account/closed',
    tokens: [[0,"account"],[0,"closed"]],
    types: placeholder as Registry['account.closed.show']['types'],
  },
  'account.closed.reopen': {
    methods: ["POST"],
    pattern: '/account/reopen',
    tokens: [[0,"account"],[0,"reopen"]],
    types: placeholder as Registry['account.closed.reopen']['types'],
  },
  'settings.reauth.store': {
    methods: ["POST"],
    pattern: '/settings/reauth',
    tokens: [[0,"settings"],[0,"reauth"]],
    types: placeholder as Registry['settings.reauth.store']['types'],
  },
  'settings.security.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/security',
    tokens: [[0,"settings"],[0,"security"]],
    types: placeholder as Registry['settings.security.show']['types'],
  },
  'settings.security.password.update': {
    methods: ["POST"],
    pattern: '/settings/security/password',
    tokens: [[0,"settings"],[0,"security"],[0,"password"]],
    types: placeholder as Registry['settings.security.password.update']['types'],
  },
  'settings.account.email.request': {
    methods: ["POST"],
    pattern: '/settings/account/email',
    tokens: [[0,"settings"],[0,"account"],[0,"email"]],
    types: placeholder as Registry['settings.account.email.request']['types'],
  },
  'settings.security.twoFactor.setup': {
    methods: ["POST"],
    pattern: '/settings/security/2fa/setup',
    tokens: [[0,"settings"],[0,"security"],[0,"2fa"],[0,"setup"]],
    types: placeholder as Registry['settings.security.twoFactor.setup']['types'],
  },
  'settings.security.twoFactor.confirm': {
    methods: ["POST"],
    pattern: '/settings/security/2fa/confirm',
    tokens: [[0,"settings"],[0,"security"],[0,"2fa"],[0,"confirm"]],
    types: placeholder as Registry['settings.security.twoFactor.confirm']['types'],
  },
  'settings.security.twoFactor.recoveryCodes': {
    methods: ["POST"],
    pattern: '/settings/security/2fa/recovery-codes',
    tokens: [[0,"settings"],[0,"security"],[0,"2fa"],[0,"recovery-codes"]],
    types: placeholder as Registry['settings.security.twoFactor.recoveryCodes']['types'],
  },
  'settings.security.twoFactor.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/security/2fa',
    tokens: [[0,"settings"],[0,"security"],[0,"2fa"]],
    types: placeholder as Registry['settings.security.twoFactor.destroy']['types'],
  },
  'settings.security.passkeys.options': {
    methods: ["POST"],
    pattern: '/settings/security/passkeys/options',
    tokens: [[0,"settings"],[0,"security"],[0,"passkeys"],[0,"options"]],
    types: placeholder as Registry['settings.security.passkeys.options']['types'],
  },
  'settings.security.passkeys.store': {
    methods: ["POST"],
    pattern: '/settings/security/passkeys',
    tokens: [[0,"settings"],[0,"security"],[0,"passkeys"]],
    types: placeholder as Registry['settings.security.passkeys.store']['types'],
  },
  'settings.security.passkeys.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/security/passkeys/:id',
    tokens: [[0,"settings"],[0,"security"],[0,"passkeys"],[1,"id"]],
    types: placeholder as Registry['settings.security.passkeys.destroy']['types'],
  },
  'settings.security.devices.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/security/devices/:id',
    tokens: [[0,"settings"],[0,"security"],[0,"devices"],[1,"id"]],
    types: placeholder as Registry['settings.security.devices.destroy']['types'],
  },
  'settings.security.devices.revokeOthers': {
    methods: ["POST"],
    pattern: '/settings/security/devices/revoke-others',
    tokens: [[0,"settings"],[0,"security"],[0,"devices"],[0,"revoke-others"]],
    types: placeholder as Registry['settings.security.devices.revokeOthers']['types'],
  },
  'settings.reauth.passkey.options': {
    methods: ["POST"],
    pattern: '/settings/reauth/passkey/options',
    tokens: [[0,"settings"],[0,"reauth"],[0,"passkey"],[0,"options"]],
    types: placeholder as Registry['settings.reauth.passkey.options']['types'],
  },
  'settings.reauth.passkey.verify': {
    methods: ["POST"],
    pattern: '/settings/reauth/passkey/verify',
    tokens: [[0,"settings"],[0,"reauth"],[0,"passkey"],[0,"verify"]],
    types: placeholder as Registry['settings.reauth.passkey.verify']['types'],
  },
  'admin': {
    methods: ["GET","HEAD"],
    pattern: '/admin',
    tokens: [[0,"admin"]],
    types: placeholder as Registry['admin']['types'],
  },
  'admin.instance.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/instance',
    tokens: [[0,"admin"],[0,"instance"]],
    types: placeholder as Registry['admin.instance.show']['types'],
  },
  'admin.instance.general.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/general',
    tokens: [[0,"admin"],[0,"instance"],[0,"general"]],
    types: placeholder as Registry['admin.instance.general.update']['types'],
  },
  'admin.instance.registration.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/registration',
    tokens: [[0,"admin"],[0,"instance"],[0,"registration"]],
    types: placeholder as Registry['admin.instance.registration.update']['types'],
  },
  'admin.instance.legal.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/legal',
    tokens: [[0,"admin"],[0,"instance"],[0,"legal"]],
    types: placeholder as Registry['admin.instance.legal.update']['types'],
  },
  'admin.instance.mail.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/mail',
    tokens: [[0,"admin"],[0,"instance"],[0,"mail"]],
    types: placeholder as Registry['admin.instance.mail.update']['types'],
  },
  'admin.instance.mail.test': {
    methods: ["POST"],
    pattern: '/admin/instance/mail/test',
    tokens: [[0,"admin"],[0,"instance"],[0,"mail"],[0,"test"]],
    types: placeholder as Registry['admin.instance.mail.test']['types'],
  },
  'admin.instance.security.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/security',
    tokens: [[0,"admin"],[0,"instance"],[0,"security"]],
    types: placeholder as Registry['admin.instance.security.update']['types'],
  },
  'admin.instance.lifecycle.update': {
    methods: ["PATCH"],
    pattern: '/admin/instance/lifecycle',
    tokens: [[0,"admin"],[0,"instance"],[0,"lifecycle"]],
    types: placeholder as Registry['admin.instance.lifecycle.update']['types'],
  },
  'admin.channels.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/channels',
    tokens: [[0,"admin"],[0,"channels"]],
    types: placeholder as Registry['admin.channels.show']['types'],
  },
  'admin.channels.update': {
    methods: ["PATCH"],
    pattern: '/admin/channels',
    tokens: [[0,"admin"],[0,"channels"]],
    types: placeholder as Registry['admin.channels.update']['types'],
  },
  'admin.channels.test': {
    methods: ["POST"],
    pattern: '/admin/channels/test',
    tokens: [[0,"admin"],[0,"channels"],[0,"test"]],
    types: placeholder as Registry['admin.channels.test']['types'],
  },
  'admin.channels.clear': {
    methods: ["POST"],
    pattern: '/admin/channels/clear',
    tokens: [[0,"admin"],[0,"channels"],[0,"clear"]],
    types: placeholder as Registry['admin.channels.clear']['types'],
  },
  'settings.system.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/system',
    tokens: [[0,"settings"],[0,"system"]],
    types: placeholder as Registry['settings.system.show']['types'],
  },
  'settings.assistant.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/assistant',
    tokens: [[0,"settings"],[0,"assistant"]],
    types: placeholder as Registry['settings.assistant.show']['types'],
  },
  'settings.assistant.update': {
    methods: ["PATCH"],
    pattern: '/settings/assistant',
    tokens: [[0,"settings"],[0,"assistant"]],
    types: placeholder as Registry['settings.assistant.update']['types'],
  },
  'settings.appearance.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/appearance',
    tokens: [[0,"settings"],[0,"appearance"]],
    types: placeholder as Registry['settings.appearance.show']['types'],
  },
  'settings.appearance.update': {
    methods: ["PATCH"],
    pattern: '/settings/appearance',
    tokens: [[0,"settings"],[0,"appearance"]],
    types: placeholder as Registry['settings.appearance.update']['types'],
  },
  'settings.approvals.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/approvals',
    tokens: [[0,"settings"],[0,"approvals"]],
    types: placeholder as Registry['settings.approvals.show']['types'],
  },
  'settings.approvals.store': {
    methods: ["POST"],
    pattern: '/settings/approvals',
    tokens: [[0,"settings"],[0,"approvals"]],
    types: placeholder as Registry['settings.approvals.store']['types'],
  },
  'settings.approvals.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/approvals/:id',
    tokens: [[0,"settings"],[0,"approvals"],[1,"id"]],
    types: placeholder as Registry['settings.approvals.destroy']['types'],
  },
  'settings.secrets.show': {
    methods: ["GET","HEAD"],
    pattern: '/settings/secrets',
    tokens: [[0,"settings"],[0,"secrets"]],
    types: placeholder as Registry['settings.secrets.show']['types'],
  },
  'settings.secrets.store': {
    methods: ["POST"],
    pattern: '/settings/secrets',
    tokens: [[0,"settings"],[0,"secrets"]],
    types: placeholder as Registry['settings.secrets.store']['types'],
  },
  'settings.secrets.rotate': {
    methods: ["PATCH"],
    pattern: '/settings/secrets/:id',
    tokens: [[0,"settings"],[0,"secrets"],[1,"id"]],
    types: placeholder as Registry['settings.secrets.rotate']['types'],
  },
  'settings.secrets.destroy': {
    methods: ["DELETE"],
    pattern: '/settings/secrets/:id',
    tokens: [[0,"settings"],[0,"secrets"],[1,"id"]],
    types: placeholder as Registry['settings.secrets.destroy']['types'],
  },
  'approvals.show': {
    methods: ["GET","HEAD"],
    pattern: '/approvals/:id',
    tokens: [[0,"approvals"],[1,"id"]],
    types: placeholder as Registry['approvals.show']['types'],
  },
  'approvals.decide': {
    methods: ["POST"],
    pattern: '/approvals/:id/decide',
    tokens: [[0,"approvals"],[1,"id"],[0,"decide"]],
    types: placeholder as Registry['approvals.decide']['types'],
  },
  'approvals.withdraw': {
    methods: ["POST"],
    pattern: '/approvals/:id/withdraw',
    tokens: [[0,"approvals"],[1,"id"],[0,"withdraw"]],
    types: placeholder as Registry['approvals.withdraw']['types'],
  },
  'admin.appearance.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/appearance',
    tokens: [[0,"admin"],[0,"appearance"]],
    types: placeholder as Registry['admin.appearance.show']['types'],
  },
  'admin.appearance.update': {
    methods: ["PATCH"],
    pattern: '/admin/appearance',
    tokens: [[0,"admin"],[0,"appearance"]],
    types: placeholder as Registry['admin.appearance.update']['types'],
  },
  'admin.assistantPresets.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/assistant-presets',
    tokens: [[0,"admin"],[0,"assistant-presets"]],
    types: placeholder as Registry['admin.assistantPresets.show']['types'],
  },
  'admin.assistantPresets.store': {
    methods: ["POST"],
    pattern: '/admin/assistant-presets',
    tokens: [[0,"admin"],[0,"assistant-presets"]],
    types: placeholder as Registry['admin.assistantPresets.store']['types'],
  },
  'admin.assistantPresets.defaults.update': {
    methods: ["PATCH"],
    pattern: '/admin/assistant-presets/defaults',
    tokens: [[0,"admin"],[0,"assistant-presets"],[0,"defaults"]],
    types: placeholder as Registry['admin.assistantPresets.defaults.update']['types'],
  },
  'admin.assistantPresets.update': {
    methods: ["PATCH"],
    pattern: '/admin/assistant-presets/:id',
    tokens: [[0,"admin"],[0,"assistant-presets"],[1,"id"]],
    types: placeholder as Registry['admin.assistantPresets.update']['types'],
  },
  'admin.assistantPresets.destroy': {
    methods: ["DELETE"],
    pattern: '/admin/assistant-presets/:id',
    tokens: [[0,"admin"],[0,"assistant-presets"],[1,"id"]],
    types: placeholder as Registry['admin.assistantPresets.destroy']['types'],
  },
  'admin.aiProviders.show': {
    methods: ["GET","HEAD"],
    pattern: '/admin/ai-providers',
    tokens: [[0,"admin"],[0,"ai-providers"]],
    types: placeholder as Registry['admin.aiProviders.show']['types'],
  },
  'admin.aiProviders.store': {
    methods: ["POST"],
    pattern: '/admin/ai-providers',
    tokens: [[0,"admin"],[0,"ai-providers"]],
    types: placeholder as Registry['admin.aiProviders.store']['types'],
  },
  'admin.aiProviders.update': {
    methods: ["PATCH"],
    pattern: '/admin/ai-providers/:id',
    tokens: [[0,"admin"],[0,"ai-providers"],[1,"id"]],
    types: placeholder as Registry['admin.aiProviders.update']['types'],
  },
  'admin.aiProviders.fetchModels': {
    methods: ["POST"],
    pattern: '/admin/ai-providers/:id/fetch-models',
    tokens: [[0,"admin"],[0,"ai-providers"],[1,"id"],[0,"fetch-models"]],
    types: placeholder as Registry['admin.aiProviders.fetchModels']['types'],
  },
  'admin.aiProviders.updateModel': {
    methods: ["PATCH"],
    pattern: '/admin/ai-providers/:id/models/:modelId',
    tokens: [[0,"admin"],[0,"ai-providers"],[1,"id"],[0,"models"],[1,"modelId"]],
    types: placeholder as Registry['admin.aiProviders.updateModel']['types'],
  },
} as const satisfies Record<string, AdonisEndpoint>

export { routes }

export const registry = {
  routes,
  $tree: {} as ApiDefinition,
}

declare module '@tuyau/core/types' {
  export interface UserRegistry {
    routes: typeof routes
    $tree: ApiDefinition
  }
}
