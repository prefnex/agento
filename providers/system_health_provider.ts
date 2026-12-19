import type { ApplicationService } from '@adonisjs/core/types'
import SystemHealthService from '#services/system/system_health_service'

/**
 * Binds {@link SystemHealthService} as a singleton (K059) so its
 * 30-second in-memory check cache is shared by the settings page and
 * the dashboard `systemProblems` prop across requests.
 */
export default class SystemHealthProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(SystemHealthService, () => new SystemHealthService())
  }
}
