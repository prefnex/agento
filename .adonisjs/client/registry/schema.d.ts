/* eslint-disable prettier/prettier */
/// <reference path="../manifest.d.ts" />

import type { ExtractBody, ExtractErrorResponse, ExtractQuery, ExtractQueryForGet, ExtractRawResponse, ExtractResponse, Method, PathWithRegistry, PatternsByMethod, RouteWithRegistry } from '@tuyau/core/types'
import type { InferInput, SimpleError } from '@vinejs/vine/types'
import type { routes } from './index.ts'

export type ParamValue = string | number | bigint | boolean

export interface Registry {
  'event_stream': {
    methods: ["GET","HEAD"]
    pattern: '/__transmit/events'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: unknown
      errorResponse: unknown
      rawResponse: ExtractRawResponse<unknown>
    }
  }
  'subscribe': {
    methods: ["POST"]
    pattern: '/__transmit/subscribe'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: unknown
      errorResponse: unknown
      rawResponse: ExtractRawResponse<unknown>
    }
  }
  'unsubscribe': {
    methods: ["POST"]
    pattern: '/__transmit/unsubscribe'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: unknown
      errorResponse: unknown
      rawResponse: ExtractRawResponse<unknown>
    }
  }
  'home': {
    methods: ["GET","HEAD"]
    pattern: '/'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/home_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/home_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/home_controller').default['index']>>>
    }
  }
  'health': {
    methods: ["GET","HEAD"]
    pattern: '/health'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/health_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/health_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/health_controller').default['index']>>>
    }
  }
  'readiness': {
    methods: ["GET","HEAD"]
    pattern: '/ready'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/readiness_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/readiness_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/readiness_controller').default['index']>>>
    }
  }
  'telegram.webhook': {
    methods: ["POST"]
    pattern: '/telegram/webhook'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/channels/telegram_webhook_controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/channels/telegram_webhook_controller').default['handle']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/channels/telegram_webhook_controller').default['handle']>>>
    }
  }
  'locale.store': {
    methods: ["POST"]
    pattern: '/locale'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/locale/set_locale_validator').setLocaleValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/locale/set_locale_validator').setLocaleValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/locale/locale_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/locale/locale_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/locale/locale_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'email_verification.notice': {
    methods: ["GET","HEAD"]
    pattern: '/verify-email'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['notice']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['notice']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['notice']>>>
    }
  }
  'email_verification.confirm': {
    methods: ["GET","HEAD"]
    pattern: '/verify-email/confirm/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['confirm']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['confirm']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['confirm']>>>
    }
  }
  'email_change.confirm': {
    methods: ["GET","HEAD"]
    pattern: '/confirm-email-change/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['confirmEmailChange']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['confirmEmailChange']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['confirmEmailChange']>>>
    }
  }
  'new_account.create': {
    methods: ["GET","HEAD"]
    pattern: '/signup'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['create']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['create']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['create']>>>
    }
  }
  'new_account.store': {
    methods: ["POST"]
    pattern: '/signup'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').signupValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').signupValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/new_account_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'session.create': {
    methods: ["GET","HEAD"]
    pattern: '/login'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/session_controller').default['create']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/session_controller').default['create']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/session_controller').default['create']>>>
    }
  }
  'session.store': {
    methods: ["POST"]
    pattern: '/login'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').loginValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').loginValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/session_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/session_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/session_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'two_factor.challenge': {
    methods: ["GET","HEAD"]
    pattern: '/login/2fa'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['challenge']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['challenge']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['challenge']>>>
    }
  }
  'two_factor.verify': {
    methods: ["POST"]
    pattern: '/login/2fa'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/two_factor_validators').verifyTwoFactorChallengeValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/two_factor_validators').verifyTwoFactorChallengeValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['verify']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['verify']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['verify']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'login.passkey.options': {
    methods: ["POST"]
    pattern: '/login/passkey/options'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['authenticationOptions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['authenticationOptions']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['authenticationOptions']>>>
    }
  }
  'login.passkey.verify': {
    methods: ["POST"]
    pattern: '/login/passkey/verify'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyAuthenticationValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyAuthenticationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyAuthentication']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyAuthentication']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyAuthentication']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'password_reset.forgot': {
    methods: ["GET","HEAD"]
    pattern: '/forgot-password'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['forgot']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['forgot']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['forgot']>>>
    }
  }
  'password_reset.send': {
    methods: ["POST"]
    pattern: '/forgot-password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').forgotPasswordValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').forgotPasswordValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['send']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['send']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['send']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'password_reset.edit': {
    methods: ["GET","HEAD"]
    pattern: '/reset-password/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['edit']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['edit']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['edit']>>>
    }
  }
  'password_reset.update': {
    methods: ["POST"]
    pattern: '/reset-password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').resetPasswordValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').resetPasswordValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/password_reset_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'dashboard': {
    methods: ["GET","HEAD"]
    pattern: '/dashboard'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/dashboard_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/dashboard_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/dashboard_controller').default['index']>>>
    }
  }
  'chats.index': {
    methods: ["GET","HEAD"]
    pattern: '/chats'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['index']>>>
    }
  }
  'chats.store': {
    methods: ["POST"]
    pattern: '/chats'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['store']>>>
    }
  }
  'chats.show': {
    methods: ["GET","HEAD"]
    pattern: '/chats/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/chats/chat_validators').chatHistoryQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'chats.messages.store': {
    methods: ["POST"]
    pattern: '/chats/:id/messages'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/conversations/web_chat').webChatTextValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/conversations/web_chat').webChatTextValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeMessage']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeMessage']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeMessage']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'chats.thinking.update': {
    methods: ["PUT"]
    pattern: '/chats/:id/thinking'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/chats/chat_validators').thinkingLevelValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/chats/chat_validators').thinkingLevelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['updateThinking']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['updateThinking']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['updateThinking']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'chats.voice.store': {
    methods: ["POST"]
    pattern: '/chats/:id/voice'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/voice/voice_conversations_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/voice/voice_conversations_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/voice/voice_conversations_controller').default['store']>>>
    }
  }
  'chats.files.store': {
    methods: ["POST"]
    pattern: '/chats/:id/files'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/conversations/web_chat').webChatFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/conversations/web_chat').webChatFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/chats/chats_controller').default['storeFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'tasks.index': {
    methods: ["GET","HEAD"]
    pattern: '/tasks'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['index']>>>
    }
  }
  'tasks.ideas.index': {
    methods: ["GET","HEAD"]
    pattern: '/tasks/ideas'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['index']>>>
    }
  }
  'tasks.ideas.refresh': {
    methods: ["POST"]
    pattern: '/tasks/ideas/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['refresh']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['refresh']>>>
    }
  }
  'tasks.ideas.start': {
    methods: ["POST"]
    pattern: '/tasks/ideas/:id/start'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['start']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['start']>>>
    }
  }
  'tasks.ideas.dismiss': {
    methods: ["POST"]
    pattern: '/tasks/ideas/:id/dismiss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['dismiss']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['dismiss']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['dismiss']>>>
    }
  }
  'tasks.ideas.snooze': {
    methods: ["POST"]
    pattern: '/tasks/ideas/:id/snooze'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/idea_validators').snoozeIdeaValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/idea_validators').snoozeIdeaValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['snooze']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/ideas_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'feed.index': {
    methods: ["GET","HEAD"]
    pattern: '/feed'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['index']>>>
    }
  }
  'feed.save': {
    methods: ["POST"]
    pattern: '/feed'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/feed/feed_validators').saveFeedValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/feed/feed_validators').saveFeedValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['save']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['save']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['save']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'feed.refresh': {
    methods: ["POST"]
    pattern: '/feed/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['refresh']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['refresh']>>>
    }
  }
  'feed.setStatus': {
    methods: ["POST"]
    pattern: '/feed/status'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/feed/feed_validators').setFeedStatusValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/feed/feed_validators').setFeedStatusValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['setStatus']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['setStatus']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['setStatus']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'feed.discuss': {
    methods: ["POST"]
    pattern: '/feed/items/:id/discuss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['discuss']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['discuss']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/feed/feed_controller').default['discuss']>>>
    }
  }
  'tasks.goals.store': {
    methods: ["POST"]
    pattern: '/tasks/goals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').createGoalValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').createGoalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['storeGoal']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['storeGoal']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['storeGoal']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'tasks.goals.update': {
    methods: ["PATCH"]
    pattern: '/tasks/goals/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['updateGoal']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['updateGoal']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['updateGoal']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'tasks.pause': {
    methods: ["POST"]
    pattern: '/tasks/:id/pause'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['pause']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['pause']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['pause']>>>
    }
  }
  'tasks.resume': {
    methods: ["POST"]
    pattern: '/tasks/:id/resume'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['resume']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['resume']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['resume']>>>
    }
  }
  'tasks.requestApproval': {
    methods: ["POST"]
    pattern: '/tasks/:id/request-approval'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').reRequestApprovalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').reRequestApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['requestApproval']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['requestApproval']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['requestApproval']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'tasks.cancel': {
    methods: ["POST"]
    pattern: '/tasks/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['cancel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/tasks/tasks_controller').default['cancel']>>>
    }
  }
  'schedule.index': {
    methods: ["GET","HEAD"]
    pattern: '/schedule'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['index']>>>
    }
  }
  'schedule.reminders.store': {
    methods: ["POST"]
    pattern: '/schedule/reminders'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').createReminderValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').createReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['storeReminder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['storeReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['storeReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'schedule.reminders.update': {
    methods: ["PATCH"]
    pattern: '/schedule/reminders/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').updateReminderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').updateReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['updateReminder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['updateReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['updateReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'schedule.reminders.cancel': {
    methods: ["POST"]
    pattern: '/schedule/reminders/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['cancelReminder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['cancelReminder']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['cancelReminder']>>>
    }
  }
  'schedule.reminders.snooze': {
    methods: ["POST"]
    pattern: '/schedule/reminders/:id/snooze'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').snoozeReminderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').snoozeReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['snoozeReminder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['snoozeReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['snoozeReminder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'schedule.monitors.stop': {
    methods: ["POST"]
    pattern: '/schedule/monitors/:id/stop'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['stopMonitor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['stopMonitor']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['stopMonitor']>>>
    }
  }
  'schedule.monitors.extend': {
    methods: ["POST"]
    pattern: '/schedule/monitors/:id/extend'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').extendMonitorValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').extendMonitorValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['extendMonitor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['extendMonitor']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['extendMonitor']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'schedule.digest.save': {
    methods: ["POST"]
    pattern: '/schedule/digest'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').saveDigestValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').saveDigestValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['saveDigest']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['saveDigest']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['saveDigest']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'schedule.suggestions.accept': {
    methods: ["POST"]
    pattern: '/schedule/suggestions/:id/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['acceptSuggestion']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['acceptSuggestion']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['acceptSuggestion']>>>
    }
  }
  'schedule.suggestions.dismiss': {
    methods: ["POST"]
    pattern: '/schedule/suggestions/:id/dismiss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['dismissSuggestion']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['dismissSuggestion']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/schedule/schedule_controller').default['dismissSuggestion']>>>
    }
  }
  'memory.index': {
    methods: ["GET","HEAD"]
    pattern: '/memory'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/memory/memory_validators').memoryIndexQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'memory.importShow': {
    methods: ["GET","HEAD"]
    pattern: '/memory/import'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImport']>>>
    }
  }
  'memory.importStore': {
    methods: ["POST"]
    pattern: '/memory/import'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').createMemoryImportPasteValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').createMemoryImportPasteValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['storeImport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['storeImport']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['storeImport']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'memory.importReview': {
    methods: ["GET","HEAD"]
    pattern: '/memory/import/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImportReview']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImportReview']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['showImportReview']>>>
    }
  }
  'memory.importSelect': {
    methods: ["POST"]
    pattern: '/memory/import/:id/select'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').memoryImportSelectValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').memoryImportSelectValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['selectImport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['selectImport']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['selectImport']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'memory.importCancel': {
    methods: ["DELETE"]
    pattern: '/memory/import/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['cancelImport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['cancelImport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['cancelImport']>>>
    }
  }
  'memory.autoMemory': {
    methods: ["PATCH"]
    pattern: '/memory/auto-memory'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').updateAutoMemoryValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').updateAutoMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['updateAutoMemory']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'memory.confirmPending': {
    methods: ["PATCH"]
    pattern: '/memory/pending/:id/confirm'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['confirmPending']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['confirmPending']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['confirmPending']>>>
    }
  }
  'memory.dismissPending': {
    methods: ["DELETE"]
    pattern: '/memory/pending/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['dismissPending']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['dismissPending']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['dismissPending']>>>
    }
  }
  'memory.update': {
    methods: ["PATCH"]
    pattern: '/memory/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').updateMemoryValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').updateMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'memory.destroy': {
    methods: ["DELETE"]
    pattern: '/memory/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/memory/memory_controller').default['destroy']>>>
    }
  }
  'vault.index': {
    methods: ["GET","HEAD"]
    pattern: '/vault'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/vault/vault_validators').vaultIndexQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.files.store': {
    methods: ["POST"]
    pattern: '/vault/files'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').vaultUploadValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').vaultUploadValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['upload']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['upload']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['upload']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.files.download': {
    methods: ["GET","HEAD"]
    pattern: '/vault/files/:id/download'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['download']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['download']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['download']>>>
    }
  }
  'vault.files.preview': {
    methods: ["GET","HEAD"]
    pattern: '/vault/files/:id/preview'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['preview']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['preview']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['preview']>>>
    }
  }
  'vault.files.rename': {
    methods: ["PATCH"]
    pattern: '/vault/files/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.files.move': {
    methods: ["PATCH"]
    pattern: '/vault/files/:id/move'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.files.trash': {
    methods: ["DELETE"]
    pattern: '/vault/files/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['trashFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['trashFile']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['trashFile']>>>
    }
  }
  'vault.files.restore': {
    methods: ["POST"]
    pattern: '/vault/files/:id/restore'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['restoreFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['restoreFile']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['restoreFile']>>>
    }
  }
  'vault.folders.store': {
    methods: ["POST"]
    pattern: '/vault/folders'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').createVaultFolderValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').createVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeFolder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.folders.rename': {
    methods: ["PATCH"]
    pattern: '/vault/folders/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFolderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFolder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['renameFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.folders.move': {
    methods: ["PATCH"]
    pattern: '/vault/folders/:id/move'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFolderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFolder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['moveFolder']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.folders.destroy': {
    methods: ["DELETE"]
    pattern: '/vault/folders/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['destroyFolder']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['destroyFolder']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['destroyFolder']>>>
    }
  }
  'vault.locations.store': {
    methods: ["POST"]
    pattern: '/vault/locations'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').createStorageLocationValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').createStorageLocationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['storeLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.locations.default': {
    methods: ["POST"]
    pattern: '/vault/locations/:id/default'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['setDefaultLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['setDefaultLocation']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['setDefaultLocation']>>>
    }
  }
  'vault.locations.disconnect': {
    methods: ["POST"]
    pattern: '/vault/locations/:id/disconnect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').disconnectStorageLocationValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').disconnectStorageLocationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['disconnectLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['disconnectLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['disconnectLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.files.transfer': {
    methods: ["POST"]
    pattern: '/vault/files/:id/transfer'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').transferVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').transferVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['transferFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['transferFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['transferFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.transfers.resume': {
    methods: ["POST"]
    pattern: '/vault/transfers/:id/resume'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['resumeTransfer']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['resumeTransfer']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['resumeTransfer']>>>
    }
  }
  'vault.files.understandRetry': {
    methods: ["POST"]
    pattern: '/vault/files/:id/understand-retry'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['retryUnderstanding']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['retryUnderstanding']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['retryUnderstanding']>>>
    }
  }
  'vault.deepSearch.update': {
    methods: ["PATCH"]
    pattern: '/vault/deep-search'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').updateDeepSearchValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').updateDeepSearchValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['updateDeepSearch']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['updateDeepSearch']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['updateDeepSearch']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.downloadAll.store': {
    methods: ["POST"]
    pattern: '/vault/download-all'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['requestDownloadAll']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['requestDownloadAll']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['requestDownloadAll']>>>
    }
  }
  'vault.downloadAll.consume': {
    methods: ["GET","HEAD"]
    pattern: '/vault/download-all/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['consumeDownloadAll']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['consumeDownloadAll']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/vault_controller').default['consumeDownloadAll']>>>
    }
  }
  'spaces.index': {
    methods: ["GET","HEAD"]
    pattern: '/spaces'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['index']>>>
    }
  }
  'spaces.store': {
    methods: ["POST"]
    pattern: '/spaces'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').createSpaceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').createSpaceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'spaces.show': {
    methods: ["GET","HEAD"]
    pattern: '/spaces/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['show']>>>
    }
  }
  'spaces.update': {
    methods: ["PATCH"]
    pattern: '/spaces/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').updateSpaceValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').updateSpaceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'spaces.destroy': {
    methods: ["DELETE"]
    pattern: '/spaces/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['destroy']>>>
    }
  }
  'spaces.items.store': {
    methods: ["POST"]
    pattern: '/spaces/:id/items'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').addSpaceItemValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').addSpaceItemValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['addItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['addItem']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['addItem']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'spaces.items.remove': {
    methods: ["POST"]
    pattern: '/spaces/:id/items/remove'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').removeSpaceItemValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').removeSpaceItemValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['removeItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['removeItem']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['removeItem']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'spaces.chats.store': {
    methods: ["POST"]
    pattern: '/spaces/:id/chats'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['startSideChat']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['startSideChat']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/spaces/spaces_controller').default['startSideChat']>>>
    }
  }
  'connections.index': {
    methods: ["GET","HEAD"]
    pattern: '/connections'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['index']>>>
    }
  }
  'connections.oauth.callback': {
    methods: ["GET","HEAD"]
    pattern: '/connections/:connector/callback'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { connector: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['callback']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['callback']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['callback']>>>
    }
  }
  'connections.accessLevel.update': {
    methods: ["PATCH"]
    pattern: '/connections/:id/access-level'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').setAccessLevelValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').setAccessLevelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['setAccessLevel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['setAccessLevel']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['setAccessLevel']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'connections.disconnect': {
    methods: ["POST"]
    pattern: '/connections/:id/disconnect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').disconnectConnectionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').disconnectConnectionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['disconnect']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'connections.permissions.store': {
    methods: ["POST"]
    pattern: '/connections/:id/permissions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').grantPermissionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').grantPermissionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['grantPermission']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['grantPermission']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['grantPermission']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'connections.permissions.destroy': {
    methods: ["DELETE"]
    pattern: '/connections/:id/permissions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').revokePermissionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').revokePermissionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['revokePermission']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['revokePermission']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['revokePermission']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.connectors.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/connectors'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['show']>>>
    }
  }
  'admin.connectors.credentials.update': {
    methods: ["PATCH"]
    pattern: '/admin/connectors/credentials'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/admin_connector_validators').saveConnectorCredentialsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/admin_connector_validators').saveConnectorCredentialsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.connectors.credentials.clear': {
    methods: ["POST"]
    pattern: '/admin/connectors/clear'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/admin_connector_validators').clearConnectorCredentialsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/admin_connector_validators').clearConnectorCredentialsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['clear']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['clear']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['clear']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.connectors.enabled.update': {
    methods: ["PATCH"]
    pattern: '/admin/connectors/enabled'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/admin_connector_validators').setConnectorEnabledValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/admin_connector_validators').setConnectorEnabledValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setEnabled']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setEnabled']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setEnabled']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.connectors.limits.update': {
    methods: ["PATCH"]
    pattern: '/admin/connectors/limits'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/admin_connector_validators').setConnectionsMaxActiveValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/admin_connector_validators').setConnectionsMaxActiveValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setMaxActive']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setMaxActive']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/connectors_settings_controller').default['setMaxActive']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'vault.supportOpen.store': {
    methods: ["POST"]
    pattern: '/admin/vault/support-open'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').supportOpenValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').supportOpenValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/vault/support_open_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/vault/support_open_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/vault/support_open_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.storageBackends.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/storage-backends'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['show']>>>
    }
  }
  'admin.storageBackends.primary.update': {
    methods: ["PATCH"]
    pattern: '/admin/storage-backends/primary'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/instance_account_validators').setPrimaryStorageBackendValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/instance_account_validators').setPrimaryStorageBackendValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['setPrimary']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['setPrimary']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['setPrimary']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.accounts.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/accounts'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['show']>>>
    }
  }
  'admin.accounts.store': {
    methods: ["POST"]
    pattern: '/admin/accounts'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/instance_account_validators').createInstanceAccountValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/instance_account_validators').createInstanceAccountValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.accounts.suspend': {
    methods: ["POST"]
    pattern: '/admin/accounts/:id/suspend'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['suspend']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['suspend']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['suspend']>>>
    }
  }
  'admin.accounts.restore': {
    methods: ["POST"]
    pattern: '/admin/accounts/:id/restore'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['restore']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['restore']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_accounts_controller').default['restore']>>>
    }
  }
  'admin.storageBackends.limits.update': {
    methods: ["PATCH"]
    pattern: '/admin/storage-backends/limits'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').vaultLimitsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').vaultLimitsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['updateLimits']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['updateLimits']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['updateLimits']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.storageBackends.store': {
    methods: ["POST"]
    pattern: '/admin/storage-backends'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').createStorageBackendValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').createStorageBackendValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.storageBackends.update': {
    methods: ["PATCH"]
    pattern: '/admin/storage-backends/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').updateStorageBackendValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').updateStorageBackendValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/storage_backends_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.goalCategories.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/goal-categories'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['show']>>>
    }
  }
  'admin.goalCategories.update': {
    methods: ["PATCH"]
    pattern: '/admin/goal-categories/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalCategoryValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalCategoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/goal_categories_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'privacy.forgetItem': {
    methods: ["POST"]
    pattern: '/memory/:id/forget'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetItem']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetItem']>>>
    }
  }
  'privacy.forgetTopic': {
    methods: ["POST"]
    pattern: '/privacy/forget/topic'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/erasure_validators').forgetTopicValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/erasure_validators').forgetTopicValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetTopic']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetTopic']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetTopic']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'privacy.forgetConversation': {
    methods: ["POST"]
    pattern: '/privacy/forget/conversation/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetConversation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetConversation']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetConversation']>>>
    }
  }
  'privacy.forgetFile': {
    methods: ["POST"]
    pattern: '/privacy/forget/file'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/erasure_validators').forgetFileValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/erasure_validators').forgetFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'privacy.forgetEverything': {
    methods: ["POST"]
    pattern: '/privacy/forget/everything'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetEverything']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetEverything']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['forgetEverything']>>>
    }
  }
  'privacy.forgetPreview': {
    methods: ["GET","HEAD"]
    pattern: '/privacy/forget/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['showPreview']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['showPreview']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['showPreview']>>>
    }
  }
  'privacy.forgetConfirm': {
    methods: ["POST"]
    pattern: '/privacy/forget/:id/confirm'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['confirm']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['confirm']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['confirm']>>>
    }
  }
  'privacy.forgetCancel': {
    methods: ["POST"]
    pattern: '/privacy/forget/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['cancel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/privacy/erasure_controller').default['cancel']>>>
    }
  }
  'terms.accept.show': {
    methods: ["GET","HEAD"]
    pattern: '/terms/accept'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['show']>>>
    }
  }
  'terms.accept.store': {
    methods: ["POST"]
    pattern: '/terms/accept'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/terms_acceptance_controller').default['store']>>>
    }
  }
  'email_verification.resend': {
    methods: ["POST"]
    pattern: '/verify-email/resend'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['resend']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['resend']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/email_verification_controller').default['resend']>>>
    }
  }
  'session.destroy': {
    methods: ["POST"]
    pattern: '/logout'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/session_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/session_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/session_controller').default['destroy']>>>
    }
  }
  'settings.account.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/account'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['show']>>>
    }
  }
  'settings.account.update': {
    methods: ["PATCH"]
    pattern: '/settings/account'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').updateProfileValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').updateProfileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/account_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.account.pause': {
    methods: ["POST"]
    pattern: '/settings/account/pause'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/lifecycle_validators').pauseAssistantValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/lifecycle_validators').pauseAssistantValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['pause']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['pause']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['pause']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.account.resume': {
    methods: ["POST"]
    pattern: '/settings/account/resume'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['resume']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['resume']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['resume']>>>
    }
  }
  'settings.account.close': {
    methods: ["POST"]
    pattern: '/settings/account/close'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['close']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['close']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['close']>>>
    }
  }
  'settings.channels.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/channels'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['show']>>>
    }
  }
  'settings.channels.telegram.linkCode': {
    methods: ["POST"]
    pattern: '/settings/channels/telegram/link-code'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['store']>>>
    }
  }
  'settings.channels.telegram.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/channels/telegram/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/channel_settings_controller').default['destroy']>>>
    }
  }
  'account.closed.show': {
    methods: ["GET","HEAD"]
    pattern: '/account/closed'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['showClosed']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['showClosed']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['showClosed']>>>
    }
  }
  'account.closed.reopen': {
    methods: ["POST"]
    pattern: '/account/reopen'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['reopen']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['reopen']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/account_lifecycle_controller').default['reopen']>>>
    }
  }
  'settings.reauth.store': {
    methods: ["POST"]
    pattern: '/settings/reauth'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').reauthValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').reauthValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/reauth_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/reauth_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/reauth_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.security.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/security'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['show']>>>
    }
  }
  'settings.security.password.update': {
    methods: ["POST"]
    pattern: '/settings/security/password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').changePasswordValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').changePasswordValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['updatePassword']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['updatePassword']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['updatePassword']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.account.email.request': {
    methods: ["POST"]
    pattern: '/settings/account/email'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').changeEmailValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').changeEmailValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['requestEmailChange']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['requestEmailChange']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/security_settings_controller').default['requestEmailChange']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.security.twoFactor.setup': {
    methods: ["POST"]
    pattern: '/settings/security/2fa/setup'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['beginSetup']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['beginSetup']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['beginSetup']>>>
    }
  }
  'settings.security.twoFactor.confirm': {
    methods: ["POST"]
    pattern: '/settings/security/2fa/confirm'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/two_factor_validators').confirmTwoFactorValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/two_factor_validators').confirmTwoFactorValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['confirmSetup']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['confirmSetup']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['confirmSetup']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.security.twoFactor.recoveryCodes': {
    methods: ["POST"]
    pattern: '/settings/security/2fa/recovery-codes'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['regenerateRecoveryCodes']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['regenerateRecoveryCodes']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['regenerateRecoveryCodes']>>>
    }
  }
  'settings.security.twoFactor.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/security/2fa'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['disable']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['disable']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/two_factor_controller').default['disable']>>>
    }
  }
  'settings.security.passkeys.options': {
    methods: ["POST"]
    pattern: '/settings/security/passkeys/options'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['registrationOptions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['registrationOptions']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['registrationOptions']>>>
    }
  }
  'settings.security.passkeys.store': {
    methods: ["POST"]
    pattern: '/settings/security/passkeys'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyRegistrationValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyRegistrationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['register']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['register']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['register']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.security.passkeys.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/security/passkeys/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['destroy']>>>
    }
  }
  'settings.security.devices.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/security/devices/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['destroy']>>>
    }
  }
  'settings.security.devices.revokeOthers': {
    methods: ["POST"]
    pattern: '/settings/security/devices/revoke-others'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['revokeOthers']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['revokeOthers']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/devices_controller').default['revokeOthers']>>>
    }
  }
  'settings.security.vaultKey.export': {
    methods: ["GET","HEAD"]
    pattern: '/settings/security/vault-key/export'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['exportBundle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['exportBundle']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['exportBundle']>>>
    }
  }
  'settings.security.vaultKey.rotate': {
    methods: ["POST"]
    pattern: '/settings/security/vault-key/rotate'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/keys/vault_key_validators').rotateVaultKeyValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/keys/vault_key_validators').rotateVaultKeyValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['rotate']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['rotate']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/vault_key_settings_controller').default['rotate']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.reauth.passkey.options': {
    methods: ["POST"]
    pattern: '/settings/reauth/passkey/options'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['reauthOptions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['reauthOptions']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['reauthOptions']>>>
    }
  }
  'settings.reauth.passkey.verify': {
    methods: ["POST"]
    pattern: '/settings/reauth/passkey/verify'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyAuthenticationValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/passkey_validators').verifyPasskeyAuthenticationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyReauth']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyReauth']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/passkey_controller').default['verifyReauth']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin': {
    methods: ["GET","HEAD"]
    pattern: '/admin'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin_controller').default['index']>>>
    }
  }
  'admin.instance.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/instance'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['show']>>>
    }
  }
  'admin.instance.general.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/general'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').generalSettingsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').generalSettingsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateGeneral']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateGeneral']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateGeneral']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.registration.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/registration'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').registrationSettingsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').registrationSettingsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRegistration']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRegistration']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRegistration']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.legal.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/legal'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').legalSettingsFormValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').legalSettingsFormValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLegal']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLegal']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLegal']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.mail.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/mail'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').mailSettingsFormValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').mailSettingsFormValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateMail']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateMail']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateMail']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.mail.test': {
    methods: ["POST"]
    pattern: '/admin/instance/mail/test'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').testMailValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').testMailValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['sendTestMail']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['sendTestMail']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['sendTestMail']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.security.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/security'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').securitySettingsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').securitySettingsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateSecurity']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateSecurity']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateSecurity']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.lifecycle.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/lifecycle'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').lifecycleSettingsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').lifecycleSettingsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLifecycle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLifecycle']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateLifecycle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.retentionOptions.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/retention-options'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').retentionOptionsFormValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').retentionOptionsFormValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRetentionOptions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRetentionOptions']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateRetentionOptions']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.dataExport.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/data-export'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').dataExportAvailabilityValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').dataExportAvailabilityValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateDataExport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateDataExport']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateDataExport']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.instance.taskCaps.update': {
    methods: ["PATCH"]
    pattern: '/admin/instance/task-caps'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/settings/instance_settings_validators').taskCapsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/settings/instance_settings_validators').taskCapsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateTaskCaps']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateTaskCaps']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/instance_settings_controller').default['updateTaskCaps']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.channels.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/channels'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['show']>>>
    }
  }
  'admin.channels.connect': {
    methods: ["POST"]
    pattern: '/admin/channels/telegram/connect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramConnectValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramConnectValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['connect']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['connect']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['connect']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.channels.test': {
    methods: ["POST"]
    pattern: '/admin/channels/test'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramTestConnectionValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramTestConnectionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['test']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['test']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['test']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.channels.rotateSecret': {
    methods: ["POST"]
    pattern: '/admin/channels/telegram/rotate-secret'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramRotateSecretValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramRotateSecretValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['rotateSecret']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['rotateSecret']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['rotateSecret']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.channels.reregister': {
    methods: ["POST"]
    pattern: '/admin/channels/telegram/reregister'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramReregisterValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramReregisterValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['reregister']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['reregister']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['reregister']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.channels.disconnect': {
    methods: ["POST"]
    pattern: '/admin/channels/telegram/disconnect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramDisconnectValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/channels/telegram_settings_validators').telegramDisconnectValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['disconnect']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/channels_settings_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.system.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/system'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/system_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/system_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/system_settings_controller').default['show']>>>
    }
  }
  'settings.assistant.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/assistant'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['show']>>>
    }
  }
  'settings.assistant.update': {
    methods: ["PATCH"]
    pattern: '/settings/assistant'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').updateAssistantProfileValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').updateAssistantProfileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/assistant_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.welcome.store': {
    methods: ["POST"]
    pattern: '/assistant/welcome'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').welcomeChoiceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').welcomeChoiceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.welcome.saveDraft': {
    methods: ["POST"]
    pattern: '/assistant/welcome/drafts/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').saveWelcomeDraftValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').saveWelcomeDraftValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['saveDraft']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['saveDraft']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/welcome_controller').default['saveDraft']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.files.show': {
    methods: ["GET","HEAD"]
    pattern: '/assistant/files/:file'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { file: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantFileParamsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.files.updateMemory': {
    methods: ["PUT"]
    pattern: '/assistant/files/memory'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').saveMemoryDocumentValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').saveMemoryDocumentValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['updateMemory']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['updateMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['updateMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.files.update': {
    methods: ["PUT"]
    pattern: '/assistant/files/:kind'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>|InferInput<(typeof import('#validators/personalization/assistant_validators').saveAssistantDocumentValidator)>>
      paramsTuple: [ParamValue]
      params: { kind: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>|InferInput<(typeof import('#validators/personalization/assistant_validators').saveAssistantDocumentValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.files.restore': {
    methods: ["POST"]
    pattern: '/assistant/files/:kind/versions/:id/restore'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { kind: ParamValue; id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['restore']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['restore']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/personalization/assistant_files_controller').default['restore']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.appearance.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/appearance'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['show']>>>
    }
  }
  'settings.appearance.update': {
    methods: ["PATCH"]
    pattern: '/settings/appearance'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/appearance/theme_validators').updateUserAppearanceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/appearance/theme_validators').updateUserAppearanceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/appearance_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.approvals.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/approvals'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['show']>>>
    }
  }
  'settings.approvals.store': {
    methods: ["POST"]
    pattern: '/settings/approvals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/approvals/approval_validators').createStandingApprovalValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/approvals/approval_validators').createStandingApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.approvals.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/approvals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/approvals_settings_controller').default['destroy']>>>
    }
  }
  'settings.secrets.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/secrets'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['show']>>>
    }
  }
  'settings.secrets.store': {
    methods: ["POST"]
    pattern: '/settings/secrets'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/secrets/secret_validators').createUserSecretValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/secrets/secret_validators').createUserSecretValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.secrets.rotate': {
    methods: ["PATCH"]
    pattern: '/settings/secrets/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/secrets/secret_validators').rotateUserSecretValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/secrets/secret_validators').rotateUserSecretValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['rotate']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['rotate']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['rotate']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.secrets.destroy': {
    methods: ["DELETE"]
    pattern: '/settings/secrets/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/secrets_settings_controller').default['destroy']>>>
    }
  }
  'settings.privacy.show': {
    methods: ["GET","HEAD"]
    pattern: '/settings/privacy'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['show']>>>
    }
  }
  'settings.privacy.autoMemory.update': {
    methods: ["PATCH"]
    pattern: '/settings/privacy/auto-memory'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').updateAutoMemoryValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').updateAutoMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateAutoMemory']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.privacy.retention.update': {
    methods: ["PATCH"]
    pattern: '/settings/privacy/retention'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').retentionUpdateValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').retentionUpdateValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateRetention']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateRetention']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['updateRetention']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'settings.privacy.export.request': {
    methods: ["POST"]
    pattern: '/settings/privacy/export'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['requestExport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['requestExport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['requestExport']>>>
    }
  }
  'settings.privacy.export.download': {
    methods: ["GET","HEAD"]
    pattern: '/settings/privacy/export/download'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['downloadExport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['downloadExport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['downloadExport']>>>
    }
  }
  'settings.privacy.eraseEverything': {
    methods: ["POST"]
    pattern: '/settings/privacy/erase-everything'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').eraseEverythingValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').eraseEverythingValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['eraseEverything']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['eraseEverything']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/settings/privacy_settings_controller').default['eraseEverything']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'approvals.show': {
    methods: ["GET","HEAD"]
    pattern: '/approvals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['show']>>>
    }
  }
  'approvals.decide': {
    methods: ["POST"]
    pattern: '/approvals/:id/decide'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/approvals/approval_validators').decideApprovalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/approvals/approval_validators').decideApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['decide']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['decide']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['decide']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'approvals.withdraw': {
    methods: ["POST"]
    pattern: '/approvals/:id/withdraw'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['withdraw']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['withdraw']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/approvals/approvals_controller').default['withdraw']>>>
    }
  }
  'admin.appearance.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/appearance'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['show']>>>
    }
  }
  'admin.appearance.update': {
    methods: ["PATCH"]
    pattern: '/admin/appearance'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/appearance/theme_validators').adminThemeValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/appearance/theme_validators').adminThemeValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/appearance_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.assistantPresets.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/assistant-presets'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['show']>>>
    }
  }
  'admin.assistantPresets.store': {
    methods: ["POST"]
    pattern: '/admin/assistant-presets'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').presetFormValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').presetFormValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.assistantPresets.defaults.update': {
    methods: ["PATCH"]
    pattern: '/admin/assistant-presets/defaults'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDefaultsValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDefaultsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['updateDefaults']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['updateDefaults']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['updateDefaults']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.assistantPresets.update': {
    methods: ["PATCH"]
    pattern: '/admin/assistant-presets/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').presetFormValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').presetFormValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.assistantPresets.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/assistant-presets/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/assistant_presets_controller').default['destroy']>>>
    }
  }
  'admin.aiProviders.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/ai-providers'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['show']>>>
    }
  }
  'admin.aiProviders.store': {
    methods: ["POST"]
    pattern: '/admin/ai-providers'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').createAiProviderValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').createAiProviderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.update': {
    methods: ["PATCH"]
    pattern: '/admin/ai-providers/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').updateAiProviderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').updateAiProviderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/ai-providers/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['destroy']>>>
    }
  }
  'admin.aiProviders.chooseFunctionModel': {
    methods: ["PUT"]
    pattern: '/admin/ai-providers/functions/:function'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').chooseFunctionModelValidator)>>
      paramsTuple: [ParamValue]
      params: { function: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').chooseFunctionModelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseFunctionModel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseFunctionModel']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseFunctionModel']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.chooseVoiceWorker': {
    methods: ["PUT"]
    pattern: '/admin/ai-providers/voice-worker'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').chooseVoiceWorkerValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').chooseVoiceWorkerValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseVoiceWorker']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseVoiceWorker']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['chooseVoiceWorker']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.fetchModels': {
    methods: ["POST"]
    pattern: '/admin/ai-providers/:id/fetch-models'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['fetchModels']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['fetchModels']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['fetchModels']>>>
    }
  }
  'admin.aiProviders.addModel': {
    methods: ["POST"]
    pattern: '/admin/ai-providers/:id/models'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').addAiModelValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').addAiModelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['addModel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['addModel']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['addModel']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.updateModel': {
    methods: ["PATCH"]
    pattern: '/admin/ai-providers/:id/models/:modelId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/ai/ai_provider_validators').updateAiModelValidator)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; modelId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/ai/ai_provider_validators').updateAiModelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['updateModel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['updateModel']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['updateModel']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.aiProviders.deleteModel': {
    methods: ["DELETE"]
    pattern: '/admin/ai-providers/:id/models/:modelId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; modelId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['deleteModel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['deleteModel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/admin/ai_providers_controller').default['deleteModel']>>>
    }
  }
  'extensions.page.show': {
    methods: ["GET","HEAD"]
    pattern: '/extensions/:key'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { key: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/extensions/web_extension_page_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/extensions/web_extension_page_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/extensions/web_extension_page_controller').default['show']>>>
    }
  }
  'app.authorize': {
    methods: ["GET","HEAD"]
    pattern: '/app/authorize'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['show']>>>
    }
  }
  'connections.oauth.start': {
    methods: ["GET","HEAD"]
    pattern: '/connections/:connector/start'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { connector: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['start']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/connections/connections_controller').default['start']>>>
    }
  }
  'app.authorize.store': {
    methods: ["POST"]
    pattern: '/app/authorize'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/browser_sign_in_validators').browserSignInRequestValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/browser_sign_in_validators').browserSignInRequestValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/account/app_authorization_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.instance.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/instance'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/system/instance_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/system/instance_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/system/instance_controller').default['show']>>>
    }
  }
  'api.v1.auth.signup': {
    methods: ["POST"]
    pattern: '/api/v1/auth/signup'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').signupValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').signupValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['signup']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['signup']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['signup']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.auth.login': {
    methods: ["POST"]
    pattern: '/api/v1/auth/login'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').loginValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').loginValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['login']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['login']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['login']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.auth.login.two_factor': {
    methods: ["POST"]
    pattern: '/api/v1/auth/login/2fa'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/two_factor_validators').completeTwoFactorSignInValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/two_factor_validators').completeTwoFactorSignInValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['twoFactor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['twoFactor']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['twoFactor']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.auth.browser.exchange': {
    methods: ["POST"]
    pattern: '/api/v1/auth/browser/exchange'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/browser_sign_in_validators').browserSignInExchangeValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/browser_sign_in_validators').browserSignInExchangeValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['browserExchange']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['browserExchange']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['browserExchange']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.auth.forgot_password': {
    methods: ["POST"]
    pattern: '/api/v1/auth/forgot-password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').forgotPasswordValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').forgotPasswordValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/password_reset_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/password_reset_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/password_reset_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.me.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/me'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/me_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/me_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/me_controller').default['show']>>>
    }
  }
  'api.v1.auth.logout': {
    methods: ["POST"]
    pattern: '/api/v1/auth/logout'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['logout']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['logout']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['logout']>>>
    }
  }
  'api.v1.account.reopen': {
    methods: ["POST"]
    pattern: '/api/v1/account/reopen'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/account_lifecycle_controller').default['reopen']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/account_lifecycle_controller').default['reopen']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/account_lifecycle_controller').default['reopen']>>>
    }
  }
  'api.v1.auth.verify_email.resend': {
    methods: ["POST"]
    pattern: '/api/v1/auth/verify-email/resend'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/email_verification_controller').default['resend']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/email_verification_controller').default['resend']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/email_verification_controller').default['resend']>>>
    }
  }
  'api.v1.auth.reauth': {
    methods: ["POST"]
    pattern: '/api/v1/auth/reauth'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').reauthValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').reauthValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['reauth']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['reauth']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/auth_controller').default['reauth']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/settings_controller').default['show']>>>
    }
  }
  'api.v1.terms.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/terms'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['show']>>>
    }
  }
  'api.v1.terms.accept': {
    methods: ["POST"]
    pattern: '/api/v1/terms/accept'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['accept']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['accept']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/account/terms_controller').default['accept']>>>
    }
  }
  'api.v1.settings.security.two_factor.setup': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/2fa/setup'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['beginTwoFactor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['beginTwoFactor']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['beginTwoFactor']>>>
    }
  }
  'api.v1.settings.security.two_factor.confirm': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/2fa/confirm'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/two_factor_validators').confirmTwoFactorValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/two_factor_validators').confirmTwoFactorValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['confirmTwoFactor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['confirmTwoFactor']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['confirmTwoFactor']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.conversations.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/conversations'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['index']>>>
    }
  }
  'api.v1.conversations.store': {
    methods: ["POST"]
    pattern: '/api/v1/conversations'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['store']>>>
    }
  }
  'api.v1.conversations.sidebar': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/conversations/sidebar'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['sidebar']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['sidebar']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['sidebar']>>>
    }
  }
  'api.v1.conversations.messages.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/conversations/:id/messages'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/chats/chat_validators').chatHistoryQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['messages']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['messages']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['messages']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.conversations.messages.store': {
    methods: ["POST"]
    pattern: '/api/v1/conversations/:id/messages'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/conversations/web_chat').appChatTextValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/conversations/web_chat').appChatTextValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.conversations.thinking.update': {
    methods: ["PUT"]
    pattern: '/api/v1/conversations/:id/thinking'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/chats/chat_validators').thinkingLevelValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/chats/chat_validators').thinkingLevelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['updateThinking']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['updateThinking']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/conversations_controller').default['updateThinking']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.conversations.voice.store': {
    methods: ["POST"]
    pattern: '/api/v1/conversations/:id/voice'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/voice/voice_conversations_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/voice/voice_conversations_controller').default['store']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/voice/voice_conversations_controller').default['store']>>>
    }
  }
  'api.v1.conversations.files.store': {
    methods: ["POST"]
    pattern: '/api/v1/conversations/:id/files'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/conversations/web_chat').appChatFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/conversations/web_chat').appChatFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['storeFile']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['storeFile']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/chats/messages_controller').default['storeFile']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.screen_control.session.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/screen-control/session'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['show']>>>
    }
  }
  'api.v1.screen_control.session.pause': {
    methods: ["POST"]
    pattern: '/api/v1/screen-control/sessions/:id/pause'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['pause']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['pause']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['pause']>>>
    }
  }
  'api.v1.screen_control.session.resume': {
    methods: ["POST"]
    pattern: '/api/v1/screen-control/sessions/:id/resume'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['resume']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['resume']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['resume']>>>
    }
  }
  'api.v1.screen_control.session.stop': {
    methods: ["POST"]
    pattern: '/api/v1/screen-control/sessions/:id/stop'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['stop']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['stop']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['stop']>>>
    }
  }
  'api.v1.screen_control.commands.take': {
    methods: ["POST"]
    pattern: '/api/v1/screen-control/commands/:id/take'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['takeCommand']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['takeCommand']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['takeCommand']>>>
    }
  }
  'api.v1.screen_control.commands.answer': {
    methods: ["POST"]
    pattern: '/api/v1/screen-control/commands/:id/result'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/screen_control/device_command_validators').deviceCommandResultValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/screen_control/device_command_validators').deviceCommandResultValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['answerCommand']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['answerCommand']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/screen_control/screen_control_controller').default['answerCommand']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.live.stream': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/live'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/live/live_validators').liveStreamValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['stream']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['stream']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['stream']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.live.subscribe': {
    methods: ["POST"]
    pattern: '/api/v1/live/subscribe'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/live/live_validators').liveChannelValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/live/live_validators').liveChannelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['subscribe']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['subscribe']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['subscribe']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.live.unsubscribe': {
    methods: ["POST"]
    pattern: '/api/v1/live/unsubscribe'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/live/live_validators').liveChannelValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/live/live_validators').liveChannelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['unsubscribe']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['unsubscribe']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/live/live_controller').default['unsubscribe']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.approvals.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/approvals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['show']>>>
    }
  }
  'api.v1.approvals.decide': {
    methods: ["POST"]
    pattern: '/api/v1/approvals/:id/decide'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/approvals/approval_validators').decideApprovalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/approvals/approval_validators').decideApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['decide']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['decide']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['decide']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.approvals.withdraw': {
    methods: ["POST"]
    pattern: '/api/v1/approvals/:id/withdraw'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['withdraw']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['withdraw']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/approvals/approvals_controller').default['withdraw']>>>
    }
  }
  'api.v1.tasks.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/tasks'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['index']>>>
    }
  }
  'api.v1.tasks.pause': {
    methods: ["POST"]
    pattern: '/api/v1/tasks/:id/pause'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['pause']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['pause']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['pause']>>>
    }
  }
  'api.v1.tasks.resume': {
    methods: ["POST"]
    pattern: '/api/v1/tasks/:id/resume'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['resume']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['resume']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['resume']>>>
    }
  }
  'api.v1.tasks.cancel': {
    methods: ["POST"]
    pattern: '/api/v1/tasks/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['cancel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['cancel']>>>
    }
  }
  'api.v1.tasks.request_approval': {
    methods: ["POST"]
    pattern: '/api/v1/tasks/:id/request-approval'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').reRequestApprovalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').reRequestApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['requestApproval']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['requestApproval']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/tasks_controller').default['requestApproval']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.goals.store': {
    methods: ["POST"]
    pattern: '/api/v1/goals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').createGoalValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').createGoalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.goals.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/goals/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/task_validators').updateGoalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/goals_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.ideas.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/ideas'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['index']>>>
    }
  }
  'api.v1.ideas.refresh': {
    methods: ["POST"]
    pattern: '/api/v1/ideas/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['refresh']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['refresh']>>>
    }
  }
  'api.v1.ideas.start': {
    methods: ["POST"]
    pattern: '/api/v1/ideas/:id/start'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['start']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['start']>>>
    }
  }
  'api.v1.ideas.dismiss': {
    methods: ["POST"]
    pattern: '/api/v1/ideas/:id/dismiss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['dismiss']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['dismiss']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['dismiss']>>>
    }
  }
  'api.v1.ideas.snooze': {
    methods: ["POST"]
    pattern: '/api/v1/ideas/:id/snooze'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/tasks/idea_validators').snoozeIdeaValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/tasks/idea_validators').snoozeIdeaValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['snooze']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/tasks/ideas_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.schedule.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/schedule'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['index']>>>
    }
  }
  'api.v1.reminders.store': {
    methods: ["POST"]
    pattern: '/api/v1/reminders'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').createReminderValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').createReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.reminders.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/reminders/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').updateReminderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').updateReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.reminders.cancel': {
    methods: ["POST"]
    pattern: '/api/v1/reminders/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['cancel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['cancel']>>>
    }
  }
  'api.v1.reminders.snooze': {
    methods: ["POST"]
    pattern: '/api/v1/reminders/:id/snooze'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').snoozeReminderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').snoozeReminderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['snooze']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/reminders_controller').default['snooze']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.monitors.stop': {
    methods: ["POST"]
    pattern: '/api/v1/monitors/:id/stop'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['stopMonitor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['stopMonitor']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['stopMonitor']>>>
    }
  }
  'api.v1.monitors.extend': {
    methods: ["POST"]
    pattern: '/api/v1/monitors/:id/extend'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').extendMonitorValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').extendMonitorValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['extendMonitor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['extendMonitor']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['extendMonitor']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.digest.save': {
    methods: ["POST"]
    pattern: '/api/v1/digest'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/schedule/schedule_validators').saveDigestValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/schedule/schedule_validators').saveDigestValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['saveDigest']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['saveDigest']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['saveDigest']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.suggestions.accept': {
    methods: ["POST"]
    pattern: '/api/v1/suggestions/:id/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['acceptSuggestion']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['acceptSuggestion']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['acceptSuggestion']>>>
    }
  }
  'api.v1.suggestions.dismiss': {
    methods: ["POST"]
    pattern: '/api/v1/suggestions/:id/dismiss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['dismissSuggestion']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['dismissSuggestion']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/schedule/schedule_controller').default['dismissSuggestion']>>>
    }
  }
  'api.v1.feed.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/feed'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['show']>>>
    }
  }
  'api.v1.feed.update': {
    methods: ["PUT"]
    pattern: '/api/v1/feed'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/feed/feed_validators').saveFeedValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/feed/feed_validators').saveFeedValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.feed.status': {
    methods: ["POST"]
    pattern: '/api/v1/feed/status'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/feed/feed_validators').setFeedStatusValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/feed/feed_validators').setFeedStatusValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['setStatus']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['setStatus']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['setStatus']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.feed.refresh': {
    methods: ["POST"]
    pattern: '/api/v1/feed/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['refresh']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['refresh']>>>
    }
  }
  'api.v1.feed.items.discuss': {
    methods: ["POST"]
    pattern: '/api/v1/feed/items/:id/discuss'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['discuss']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['discuss']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/feed/feed_controller').default['discuss']>>>
    }
  }
  'api.v1.memories.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/memories'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/memory/memory_validators').memoryIndexQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.memories.changes': {
    methods: ["POST"]
    pattern: '/api/v1/memories/changes'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').saveMemoryDocumentValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').saveMemoryDocumentValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['saveDocument']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['saveDocument']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['saveDocument']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.memories.auto': {
    methods: ["PATCH"]
    pattern: '/api/v1/memories/auto'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').updateAutoMemoryValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').updateAutoMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['updateAuto']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['updateAuto']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['updateAuto']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.memories.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/memories/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').updateMemoryValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').updateMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.memories.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/memories/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['destroy']>>>
    }
  }
  'api.v1.memories.pending.confirm': {
    methods: ["PATCH"]
    pattern: '/api/v1/memories/pending/:id/confirm'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['confirmPending']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['confirmPending']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['confirmPending']>>>
    }
  }
  'api.v1.memories.pending.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/memories/pending/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['dismissPending']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['dismissPending']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memories_controller').default['dismissPending']>>>
    }
  }
  'api.v1.memory_imports.store': {
    methods: ["POST"]
    pattern: '/api/v1/memory-imports'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').createMemoryImportPasteValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').createMemoryImportPasteValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.memory_imports.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/memory-imports/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['show']>>>
    }
  }
  'api.v1.memory_imports.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/memory-imports/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['destroy']>>>
    }
  }
  'api.v1.memory_imports.select': {
    methods: ["POST"]
    pattern: '/api/v1/memory-imports/:id/select'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/memory/memory_validators').memoryImportSelectValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/memory/memory_validators').memoryImportSelectValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['select']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['select']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/memory/memory_imports_controller').default['select']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.erasures.store': {
    methods: ["POST"]
    pattern: '/api/v1/erasures'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/erasure_validators').createErasureValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/erasure_validators').createErasureValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.erasures.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/erasures/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['show']>>>
    }
  }
  'api.v1.erasures.confirm': {
    methods: ["POST"]
    pattern: '/api/v1/erasures/:id/confirm'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['confirm']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['confirm']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['confirm']>>>
    }
  }
  'api.v1.erasures.cancel': {
    methods: ["POST"]
    pattern: '/api/v1/erasures/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['cancel']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/privacy/erasures_controller').default['cancel']>>>
    }
  }
  'api.v1.vault.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/vault'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/vault/vault_validators').vaultIndexQueryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.deep_search': {
    methods: ["PATCH"]
    pattern: '/api/v1/vault/deep-search'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').appDeepSearchValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').appDeepSearchValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['updateDeepSearch']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['updateDeepSearch']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['updateDeepSearch']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.files.store': {
    methods: ["POST"]
    pattern: '/api/v1/vault/files'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').vaultUploadValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').vaultUploadValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.files.download': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/vault/files/:id/download'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['download']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['download']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['download']>>>
    }
  }
  'api.v1.vault.files.preview': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/vault/files/:id/preview'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['preview']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['preview']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['preview']>>>
    }
  }
  'api.v1.vault.files.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/vault/files/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.files.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/vault/files/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['destroy']>>>
    }
  }
  'api.v1.vault.files.move': {
    methods: ["POST"]
    pattern: '/api/v1/vault/files/:id/move'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['move']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['move']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['move']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.files.restore': {
    methods: ["POST"]
    pattern: '/api/v1/vault/files/:id/restore'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['restore']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['restore']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['restore']>>>
    }
  }
  'api.v1.vault.files.transfer': {
    methods: ["POST"]
    pattern: '/api/v1/vault/files/:id/transfer'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').transferVaultFileValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').transferVaultFileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['transfer']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['transfer']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['transfer']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.files.understand_retry': {
    methods: ["POST"]
    pattern: '/api/v1/vault/files/:id/understand-retry'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['retryUnderstanding']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['retryUnderstanding']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_files_controller').default['retryUnderstanding']>>>
    }
  }
  'api.v1.vault.folders.store': {
    methods: ["POST"]
    pattern: '/api/v1/vault/folders'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').createVaultFolderValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').createVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.folders.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/vault/folders/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFolderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').renameVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.folders.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/vault/folders/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['destroy']>>>
    }
  }
  'api.v1.vault.folders.move': {
    methods: ["POST"]
    pattern: '/api/v1/vault/folders/:id/move'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFolderValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').moveVaultFolderValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['move']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['move']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_folders_controller').default['move']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.locations.store': {
    methods: ["POST"]
    pattern: '/api/v1/vault/locations'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').createStorageLocationValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').createStorageLocationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['storeLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['storeLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['storeLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.locations.default': {
    methods: ["POST"]
    pattern: '/api/v1/vault/locations/:id/default'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['setDefaultLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['setDefaultLocation']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['setDefaultLocation']>>>
    }
  }
  'api.v1.vault.locations.disconnect': {
    methods: ["POST"]
    pattern: '/api/v1/vault/locations/:id/disconnect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/vault/vault_validators').disconnectStorageLocationValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/vault/vault_validators').disconnectStorageLocationValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['disconnectLocation']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['disconnectLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['disconnectLocation']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.vault.transfers.resume': {
    methods: ["POST"]
    pattern: '/api/v1/vault/transfers/:id/resume'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['resumeTransfer']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['resumeTransfer']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['resumeTransfer']>>>
    }
  }
  'api.v1.vault.download_all.store': {
    methods: ["POST"]
    pattern: '/api/v1/vault/download-all'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['requestDownloadAll']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['requestDownloadAll']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['requestDownloadAll']>>>
    }
  }
  'api.v1.vault.download_all.status': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/vault/download-all/:token/status'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAllStatus']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAllStatus']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAllStatus']>>>
    }
  }
  'api.v1.vault.download_all.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/vault/download-all/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAll']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAll']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/vault/vault_controller').default['downloadAll']>>>
    }
  }
  'api.v1.spaces.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/spaces'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['index']>>>
    }
  }
  'api.v1.spaces.store': {
    methods: ["POST"]
    pattern: '/api/v1/spaces'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').createSpaceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').createSpaceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.spaces.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/spaces/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['show']>>>
    }
  }
  'api.v1.spaces.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/spaces/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').updateSpaceValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').updateSpaceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.spaces.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/spaces/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['destroy']>>>
    }
  }
  'api.v1.spaces.items.store': {
    methods: ["POST"]
    pattern: '/api/v1/spaces/:id/items'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').addSpaceItemValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').addSpaceItemValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['addItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['addItem']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['addItem']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.spaces.items.remove': {
    methods: ["POST"]
    pattern: '/api/v1/spaces/:id/items/remove'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/spaces/space_validators').removeSpaceItemValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/spaces/space_validators').removeSpaceItemValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['removeItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['removeItem']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['removeItem']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.spaces.chats.store': {
    methods: ["POST"]
    pattern: '/api/v1/spaces/:id/chats'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['startSideChat']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['startSideChat']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/spaces/spaces_controller').default['startSideChat']>>>
    }
  }
  'api.v1.connections.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/connections'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['index']>>>
    }
  }
  'api.v1.connections.browser_url': {
    methods: ["POST"]
    pattern: '/api/v1/connections/:connector/browser-url'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').connectionBrowserUrlValidator)>>
      paramsTuple: [ParamValue]
      params: { connector: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').connectionBrowserUrlValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['browserUrl']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['browserUrl']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['browserUrl']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.connections.access_level': {
    methods: ["PATCH"]
    pattern: '/api/v1/connections/:id/access-level'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').setAccessLevelValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').setAccessLevelValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['setAccessLevel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['setAccessLevel']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['setAccessLevel']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.connections.disconnect': {
    methods: ["POST"]
    pattern: '/api/v1/connections/:id/disconnect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').appDisconnectConnectionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').appDisconnectConnectionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['disconnect']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['disconnect']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.connections.permissions.store': {
    methods: ["POST"]
    pattern: '/api/v1/connections/:id/permissions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').grantPermissionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').grantPermissionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['grantPermission']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['grantPermission']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['grantPermission']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.connections.permissions.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/connections/:id/permissions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/connections/connection_validators').revokePermissionValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/connections/connection_validators').revokePermissionValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['revokePermission']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['revokePermission']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/connections/connections_controller').default['revokePermission']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.account.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/account'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['show']>>>
    }
  }
  'api.v1.settings.account.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/account'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/user').updateProfileValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/user').updateProfileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.account.pause': {
    methods: ["POST"]
    pattern: '/api/v1/settings/account/pause'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/lifecycle_validators').pauseAssistantValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/lifecycle_validators').pauseAssistantValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['pause']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['pause']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['pause']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.account.resume': {
    methods: ["POST"]
    pattern: '/api/v1/settings/account/resume'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['resume']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['resume']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['resume']>>>
    }
  }
  'api.v1.settings.account.close': {
    methods: ["POST"]
    pattern: '/api/v1/settings/account/close'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['close']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['close']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['close']>>>
    }
  }
  'api.v1.settings.account.email': {
    methods: ["POST"]
    pattern: '/api/v1/settings/account/email'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').changeEmailValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').changeEmailValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['changeEmail']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['changeEmail']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/account_settings_controller').default['changeEmail']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.security.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/security'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['show']>>>
    }
  }
  'api.v1.settings.security.password': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/account/password_validators').changePasswordValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/account/password_validators').changePasswordValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['changePassword']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['changePassword']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['changePassword']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.security.recovery_codes': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/2fa/recovery-codes'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['regenerateRecoveryCodes']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['regenerateRecoveryCodes']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['regenerateRecoveryCodes']>>>
    }
  }
  'api.v1.settings.security.two_factor.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/security/2fa'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['disableTwoFactor']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['disableTwoFactor']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['disableTwoFactor']>>>
    }
  }
  'api.v1.settings.security.passkeys.browser_url': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/passkeys/browser-url'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['passkeyBrowserUrl']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['passkeyBrowserUrl']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['passkeyBrowserUrl']>>>
    }
  }
  'api.v1.settings.security.passkeys.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/security/passkeys/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['destroyPasskey']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['destroyPasskey']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['destroyPasskey']>>>
    }
  }
  'api.v1.settings.security.devices.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/security/devices/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeDevice']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeDevice']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeDevice']>>>
    }
  }
  'api.v1.settings.security.devices.revoke_others': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/devices/revoke-others'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeOtherDevices']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeOtherDevices']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['revokeOtherDevices']>>>
    }
  }
  'api.v1.settings.security.screen_control.update': {
    methods: ["PUT"]
    pattern: '/api/v1/settings/security/screen-control'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/screen_control/screen_control_validators').updateScreenControlValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/screen_control/screen_control_validators').updateScreenControlValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['updateScreenControl']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['updateScreenControl']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['updateScreenControl']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.security.vault_key.export': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/security/vault-key/export'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['exportVaultKey']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['exportVaultKey']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['exportVaultKey']>>>
    }
  }
  'api.v1.settings.security.vault_key.rotate': {
    methods: ["POST"]
    pattern: '/api/v1/settings/security/vault-key/rotate'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/keys/vault_key_validators').rotateVaultKeyValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/keys/vault_key_validators').rotateVaultKeyValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['rotateVaultKey']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['rotateVaultKey']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/security_settings_controller').default['rotateVaultKey']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/assistant'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAssistant']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAssistant']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAssistant']>>>
    }
  }
  'api.v1.settings.assistant.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/assistant'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').updateAssistantProfileValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').updateAssistantProfileValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAssistant']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAssistant']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAssistant']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.welcome.store': {
    methods: ["POST"]
    pattern: '/api/v1/settings/assistant/welcome'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').welcomeChoiceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').welcomeChoiceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.welcome.saveDraft': {
    methods: ["POST"]
    pattern: '/api/v1/settings/assistant/welcome/drafts/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').saveWelcomeDraftValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').saveWelcomeDraftValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['saveDraft']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['saveDraft']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/welcome_controller').default['saveDraft']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.documents.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/assistant/documents'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['index']>>>
    }
  }
  'api.v1.settings.assistant.documents.update': {
    methods: ["PUT"]
    pattern: '/api/v1/settings/assistant/documents/:kind'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>|InferInput<(typeof import('#validators/personalization/assistant_validators').saveAssistantDocumentValidator)>>
      paramsTuple: [ParamValue]
      params: { kind: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>|InferInput<(typeof import('#validators/personalization/assistant_validators').saveAssistantDocumentValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.documents.versions': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/assistant/documents/:kind/versions'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { kind: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['versions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['versions']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['versions']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.assistant.documents.restore': {
    methods: ["POST"]
    pattern: '/api/v1/settings/assistant/documents/:kind/versions/:id/restore'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { kind: ParamValue; id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/personalization/assistant_validators').assistantDocumentParamsValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['restore']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['restore']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/assistant_documents_controller').default['restore']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.appearance.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/appearance'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAppearance']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAppearance']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['showAppearance']>>>
    }
  }
  'api.v1.settings.appearance.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/appearance'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/appearance/theme_validators').updateUserAppearanceValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/appearance/theme_validators').updateUserAppearanceValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAppearance']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAppearance']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/preferences_controller').default['updateAppearance']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.approvals.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/approvals'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['index']>>>
    }
  }
  'api.v1.settings.approvals.store': {
    methods: ["POST"]
    pattern: '/api/v1/settings/approvals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/approvals/approval_validators').createStandingApprovalValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/approvals/approval_validators').createStandingApprovalValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.approvals.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/approvals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/standing_approvals_controller').default['destroy']>>>
    }
  }
  'api.v1.settings.secrets.index': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/secrets'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['index']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['index']>>>
    }
  }
  'api.v1.settings.secrets.store': {
    methods: ["POST"]
    pattern: '/api/v1/settings/secrets'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/secrets/secret_validators').createUserSecretValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/secrets/secret_validators').createUserSecretValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.secrets.update': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/secrets/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/secrets/secret_validators').rotateUserSecretValidator)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#validators/secrets/secret_validators').rotateUserSecretValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.secrets.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/secrets/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/secrets_controller').default['destroy']>>>
    }
  }
  'api.v1.settings.privacy.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/privacy'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['show']>>>
    }
  }
  'api.v1.settings.privacy.auto_memory': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/privacy/auto-memory'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').updateAutoMemoryValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').updateAutoMemoryValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateAutoMemory']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateAutoMemory']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.privacy.retention': {
    methods: ["PATCH"]
    pattern: '/api/v1/settings/privacy/retention'
    types: {
      body: ExtractBody<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').retentionUpdateValidator)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#validators/privacy/privacy_settings_validators').retentionUpdateValidator)>>
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateRetention']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateRetention']>>> | { status: 422; response: { errors: SimpleError[] } }
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['updateRetention']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'api.v1.settings.privacy.export.store': {
    methods: ["POST"]
    pattern: '/api/v1/settings/privacy/export'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['requestExport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['requestExport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['requestExport']>>>
    }
  }
  'api.v1.settings.privacy.export.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/privacy/export/download'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['downloadExport']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['downloadExport']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/privacy_settings_controller').default['downloadExport']>>>
    }
  }
  'api.v1.settings.channels.show': {
    methods: ["GET","HEAD"]
    pattern: '/api/v1/settings/channels'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['show']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['show']>>>
    }
  }
  'api.v1.settings.channels.link_code': {
    methods: ["POST"]
    pattern: '/api/v1/settings/channels/telegram/link-code'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['createLinkCode']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['createLinkCode']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['createLinkCode']>>>
    }
  }
  'api.v1.settings.channels.destroy': {
    methods: ["DELETE"]
    pattern: '/api/v1/settings/channels/telegram/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['destroy']>>>
      rawResponse: ExtractRawResponse<Awaited<ReturnType<import('#controllers/api/v1/settings/channel_settings_controller').default['destroy']>>>
    }
  }
}

export namespace Route {
  export type Request<Name extends keyof typeof routes> = RouteWithRegistry.Request<typeof routes, Name>
  export type Response<Name extends keyof typeof routes> = RouteWithRegistry.Response<typeof routes, Name>
  export type Params<Name extends keyof typeof routes> = RouteWithRegistry.Params<typeof routes, Name>
  export type Body<Name extends keyof typeof routes> = RouteWithRegistry.Body<typeof routes, Name>
  export type Query<Name extends keyof typeof routes> = RouteWithRegistry.Query<typeof routes, Name>
  export type Error<Name extends keyof typeof routes> = RouteWithRegistry.Error<typeof routes, Name>
}

export namespace Path {
  export type Request<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Request<typeof routes, M, P>
  export type Response<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Response<typeof routes, M, P>
  export type Params<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Params<typeof routes, M, P>
  export type Body<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Body<typeof routes, M, P>
  export type Query<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Query<typeof routes, M, P>
  export type Error<M extends Method, P extends PatternsByMethod<typeof routes, M>> =
    PathWithRegistry.Error<typeof routes, M, P>
}
