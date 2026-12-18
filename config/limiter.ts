import env from '#start/env'
import { defineConfig, stores } from '@adonisjs/limiter'
import type { InferLimiters } from '@adonisjs/limiter/types'

const limiterConfig = defineConfig({
  default: env.get('LIMITER_STORE', 'redis'),
  stores: {
    /**
     * Redis store for distributed rate limiting (IAM-20). Counters live in
     * the shared Redis database configured in config/redis.ts.
     */
    redis: stores.redis({ connectionName: 'main' }),

    /**
     * In-memory store. Only used when LIMITER_STORE=memory (for example a
     * single-process development setup); counters do not survive restarts
     * and are not shared between processes.
     */
    memory: stores.memory({}),
  },
})

export default limiterConfig

declare module '@adonisjs/limiter/types' {
  export interface LimitersList extends InferLimiters<typeof limiterConfig> {}
}
