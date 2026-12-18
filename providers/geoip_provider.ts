import type { ApplicationService } from '@adonisjs/core/types'
import GeoipLocator from '#contracts/geoip_locator'
import { getDbipLocator } from '#integrations/geoip/dbip_locator'

/**
 * Binds the GeoipLocator contract (IAM-16, ARC-21) as a singleton to the
 * local DB-IP Lite reader. The database file is read lazily on first
 * lookup, so booting never depends on it existing.
 */
export default class GeoipProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(GeoipLocator, () => getDbipLocator())
  }
}
