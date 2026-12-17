import { fileURLToPath } from 'node:url'
import type { ApplicationService } from '@adonisjs/core/types'
import UsageGate, {
  type UsageGateDecision,
  type UsageGateInput,
} from '#contracts/extensions/usage_gate'

class FixtureUsageGate extends UsageGate {
  async check(_input: UsageGateInput): Promise<UsageGateDecision> {
    return { allowed: false, reasonCode: 'fixture.limit_reached' }
  }
}

export const FIXTURE_MIGRATIONS_PATH = fileURLToPath(new URL('./migrations', import.meta.url))

export default class TestExtensionProvider {
  static readonly migrationsPaths = [FIXTURE_MIGRATIONS_PATH]

  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(UsageGate, () => new FixtureUsageGate())
  }
}
