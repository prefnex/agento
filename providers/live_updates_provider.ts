import type { ApplicationService } from '@adonisjs/core/types'
import { LiveUpdates } from '#contracts/live_updates'
import TransmitLiveUpdates, {
  type TransmitBroadcaster,
} from '#integrations/live/transmit_live_updates'

/**
 * Binds the {@link LiveUpdates} contract to the Transmit-backed
 * implementation (ARC-21, RT-07). The `transmit` container binding is
 * registered by `@adonisjs/transmit`'s own provider.
 */
export default class LiveUpdatesProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(LiveUpdates, async (resolver) => {
      const transmit = await resolver.make('transmit')
      return new TransmitLiveUpdates(transmit as unknown as TransmitBroadcaster)
    })
  }
}
