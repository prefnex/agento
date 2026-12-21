import env from '#start/env'
import { defineConfig } from '@adonisjs/transmit'
import { redis } from '@adonisjs/transmit/transports/redis'

const redisPassword = env.get('REDIS_PASSWORD')

/*
|--------------------------------------------------------------------------
| Transmit (live site updates, T108)
|--------------------------------------------------------------------------
|
| One-way SSE from server to browser. The Redis transport (RT-05) carries
| broadcasts between processes/instances: the worker generating a reply
| and the web process holding the browser's stream are usually different
| processes. Connection settings mirror config/redis.ts — the same
| shared REDIS_* env vars, never a second set of credentials.
|
*/

export default defineConfig({
  pingInterval: false,
  transport: {
    driver: redis({
      host: env.get('REDIS_HOST'),
      port: env.get('REDIS_PORT'),
      password: redisPassword ? redisPassword.release() : undefined,
      db: env.get('REDIS_DB'),
    }),
  },
})
