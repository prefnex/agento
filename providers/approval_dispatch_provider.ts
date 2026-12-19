import type { ApplicationService } from '@adonisjs/core/types'
import { ApprovalDispatchGuard } from '#contracts/approval_dispatch_guard'
import ApprovalService from '#services/approvals/approval_service'

/**
 * Binds the {@link ApprovalDispatchGuard} contract (K040-R9) to the
 * approval service, so the outbound job can resolve decided-copy
 * handling at dispatch without importing the approvals module.
 */
export default class ApprovalDispatchProvider {
  constructor(protected app: ApplicationService) {}

  register(): void {
    this.app.container.singleton(ApprovalDispatchGuard, async () => {
      return this.app.container.make(ApprovalService)
    })
  }
}
