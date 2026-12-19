/**
 * Dispatch-time guard for approval channel copies (K040-R9): the
 * outbound job asks, at send time, whether the approval behind a
 * queued copy was already decided. A decided approval's copy is sent
 * WITHOUT buttons and with the decided-outcome text (closing it at
 * birth) instead of arriving stale and clickable. On a successful
 * send the job records the external message id back onto the
 * delivery row so later sibling closes can edit it.
 *
 * Abstract class as the container token (ARC-21): the approvals
 * provider binds it to `ApprovalService`, which keeps the outbound
 * job free of any approval-module import (no dependency cycle).
 */
export abstract class ApprovalDispatchGuard {
  /** Replacement text for an already-decided copy, or null to send as-is. */
  abstract resolveLateLandingCopy(approvalId: string): Promise<string | null>
  /** Persists the landed external message id onto its delivery row. */
  abstract recordDeliveryExternalMessageId(
    deliveryId: string,
    externalMessageId: string
  ): Promise<void>
}
