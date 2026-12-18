/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import { middleware } from '#start/kernel'
import { authLoginLimiter, authSignupLimiter } from '#start/limiter'
import { controllers } from '#generated/controllers'
import router from '@adonisjs/core/services/router'

router.get('/', [controllers.Home, 'index']).as('home')

router.post('locale', [controllers.locale.Locale, 'store']).as('locale.store')

router
  .group(() => {
    router.get('signup', [controllers.NewAccount, 'create'])
    router.post('signup', [controllers.NewAccount, 'store']).use(authSignupLimiter)

    router.get('login', [controllers.Session, 'create'])
    router.post('login', [controllers.Session, 'store']).use(authLoginLimiter)
  })
  .use(middleware.guest())

router
  .group(() => {
    router
      .get('/dashboard', [controllers.Dashboard, 'index'])
      .as('dashboard')
      .use(middleware.requireTerms())
    router
      .get('/terms/accept', [controllers.account.TermsAcceptance, 'show'])
      .as('terms.accept.show')
    router
      .post('/terms/accept', [controllers.account.TermsAcceptance, 'store'])
      .as('terms.accept.store')
    router.post('logout', [controllers.Session, 'destroy'])
    router
      .get('/settings/account', [controllers.settings.AccountSettings, 'show'])
      .as('settings.account.show')
      .use(middleware.requireTerms())
    router
      .patch('/settings/account', [controllers.settings.AccountSettings, 'update'])
      .as('settings.account.update')
      .use(middleware.requireTerms())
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
  })
  .use(middleware.auth())
