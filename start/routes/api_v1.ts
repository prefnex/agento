/*
|--------------------------------------------------------------------------
| The app's API (T109)
|--------------------------------------------------------------------------
|
| JSON only, signed in with a Bearer token. Every route here must be in
| docs/api/openapi.yaml: a test compares the two (API-06).
|
*/

import { controllers } from '#generated/controllers'
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'
import { API_PREFIX } from '#config/api'

router
  .group(() => {
    router.get('/instance', [controllers.api.v1.system.Instance, 'show']).as('instance.show')

    router
      .group(() => {
        // Outside `apiAccountState`: the app reads the account in any state.
        router.get('/me', [controllers.api.v1.account.Me, 'show']).as('me.show')
      })
      .use(middleware.apiAuth())
  })
  .prefix(API_PREFIX)
  .as('api.v1')
