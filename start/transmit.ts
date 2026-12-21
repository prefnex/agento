import type { HttpContext } from '@adonisjs/core/http'
import transmit from '@adonisjs/transmit/services/main'

/*
|--------------------------------------------------------------------------
| Transmit channel authorization (T108 RT-02)
|--------------------------------------------------------------------------
|
| The only live channel is the signed-in user's own:
| `users/:userId/live`. A subscription is allowed only when the
| authenticated user IS that user. The subscribe route itself is put
| behind auth middleware in start/routes.ts, so `ctx.auth.user` is set
| here; anyone unauthenticated never reaches this callback.
|
*/

transmit.authorize<{ userId: string }>(
  'users/:userId/live',
  (ctx: HttpContext, { userId }) => ctx.auth.user?.id === userId
)
