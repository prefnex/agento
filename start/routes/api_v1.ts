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
  emailVerificationResendLimiter,
  passwordResetLimiter,
  reauthLimiter,
  twoFactorLimiter,
  vaultUploadLimiter,
} from '#start/limiter'

const { account, chats, live, system } = controllers.api.v1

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
            router.get('/terms', [account.Terms, 'show']).as('terms.show')
            router.post('/terms/accept', [account.Terms, 'accept']).as('terms.accept')
          })
          .use(
            middleware.apiAccountState({
              allow: ['TWO_FACTOR_MANDATORY', 'TERMS_ACCEPTANCE_REQUIRED'],
            })
          )

        router
          .group(() => {
            router.get('/conversations', [chats.Conversations, 'index']).as('conversations.index')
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
              .post('/conversations/:id/files', [chats.Messages, 'storeFile'])
              .as('conversations.files.store')
              .where('id', router.matchers.uuid())
              .use(middleware.vaultBodyParser())
              .use(assistantMessageLimiter)
              .use(vaultUploadLimiter)

            router.get('/live', [live.Live, 'stream']).as('live.stream')
            router.post('/live/subscribe', [live.Live, 'subscribe']).as('live.subscribe')
            router.post('/live/unsubscribe', [live.Live, 'unsubscribe']).as('live.unsubscribe')
          })
          .use(middleware.apiAccountState())
      })
      .use(middleware.apiAuth())
  })
  .prefix(API_PREFIX)
  .as('api.v1')
