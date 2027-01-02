import type { SessionStep } from '#agent/screen_control/session_tools'
import type { DeviceAction } from '#contracts/screen_control'

/** P026 SCN-19. */
const MAX_STEPS = 8

export type DeviceStep = Extract<SessionStep, { kind: 'device' }>

/** Whether a step belongs to a place on the picture the model saw. */
export function hasPlace(action: DeviceAction): boolean {
  return 'x' in action
}

/**
 * The steps of one reply that can follow each other without another look
 * (T306 DC-47): up to the first word to the session, the first mistake, a
 * close look, or a place on a screen that a program covered or a scroll moved.
 */
export function stepGroup(steps: readonly { readonly kind: string }[]): DeviceStep[] {
  const group: DeviceStep[] = []
  for (const step of steps.slice(0, MAX_STEPS) as (SessionStep | { kind: 'invalid' })[]) {
    if (step.kind !== 'device') {
      break
    }
    const isMoved = group.some(({ action }) => ['open_app', 'scroll'].includes(action.type))
    if (group.length > 0 && (step.action.type === 'zoom' || (isMoved && hasPlace(step.action)))) {
      break
    }
    group.push(step)
    if (step.action.type === 'zoom' || step.action.type === 'screenshot') {
      break
    }
  }
  return group
}

/** The text typed right after a click, where the click landed: both are one thing to check (DC-30). */
export function typedInto(step: DeviceStep, next: DeviceStep | undefined): string | undefined {
  const { action } = step
  return action.type === 'click' &&
    action.button === 'left' &&
    next?.action.type === 'type' &&
    !/[\r\n\t]/.test(next.action.text)
    ? next.action.text
    : undefined
}
