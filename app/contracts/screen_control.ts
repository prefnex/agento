/** What the app reports about the device's system (P026 SCN-05). */
export const SCREEN_CONTROL_SUPPORT = ['ready', 'permission_required', 'unsupported'] as const

export type ScreenControlSupport = (typeof SCREEN_CONTROL_SUPPORT)[number]

/**
 * The app's reason for a command it stopped or didn't start because the user
 * touched the mouse or the keyboard (P026 SCN-13).
 */
export const USER_TOOK_OVER = 'user_took_over'

export interface ScreenControlDevice {
  readonly id: string
  readonly label: string
}

/**
 * Whether the assistant can control a screen for this user now (SCN-02,
 * T306 DC-01..03), with the devices the answer is about.
 */
export type ScreenControlAvailability = (
  | {
      readonly status: 'ready' | 'offline' | 'permission_required' | 'unsupported'
      readonly devices: readonly ScreenControlDevice[]
    }
  | { readonly status: 'no_app' | 'not_enabled' | 'no_vision_model' }
) & {
  /** What the assistant is doing on a screen of the user meanwhile. */
  readonly sessions?: readonly {
    readonly device: string
    readonly goal: string
    readonly status: 'running' | 'paused' | 'waiting_approval'
  }[]
}

export const SCREEN_CONTROL_SESSION_STATUSES = [
  'running',
  'paused',
  'waiting_approval',
  'ended',
] as const

export type ScreenControlSessionStatus = (typeof SCREEN_CONTROL_SESSION_STATUSES)[number]

export type ScreenControlEndReason =
  /** The assistant finished, or said why it can't. */
  | 'completed'
  | 'gave_up'
  /** The user, from the device or the chat. */
  | 'stopped'
  | 'time_limit'
  | 'step_limit'
  | 'device_offline'
  /** Signed out, or screen control was turned off there. */
  | 'device_unavailable'
  | 'usage_limit'
  | 'failed'

export type MouseButton = 'left' | 'middle' | 'right'

/** What the app does on the device (T306 DC-11). Coordinates are pixels of the `view`. */
export type DeviceAction =
  | { readonly type: 'screenshot'; readonly screen?: number }
  | {
      readonly type: 'zoom'
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
    }
  | { readonly type: 'move'; readonly x: number; readonly y: number }
  | {
      readonly type: 'click'
      readonly x: number
      readonly y: number
      readonly button: MouseButton
      readonly count: number
    }
  | {
      readonly type: 'drag'
      readonly x: number
      readonly y: number
      readonly toX: number
      readonly toY: number
    }
  | {
      readonly type: 'scroll'
      readonly x: number
      readonly y: number
      readonly direction: 'up' | 'down' | 'left' | 'right'
      readonly amount: number
    }
  | { readonly type: 'type'; readonly text: string }
  | { readonly type: 'press'; readonly keys: readonly string[] }
  | { readonly type: 'wait'; readonly seconds: number }

/** The last picture of a whole screen, which the coordinates belong to (DC-42). */
export interface ScreenView {
  readonly screen: number
  readonly width: number
  readonly height: number
}

export interface DeviceCommand {
  readonly id: string
  readonly sessionId: string
  /** When the session ends, in ISO 8601. */
  readonly expiresAt: string
  readonly action: DeviceAction
  readonly view: ScreenView | null
}

export interface DeviceCommandResult {
  /** `refused`: the app did nothing. `failed`: it tried, and may have done a part. */
  readonly status: 'done' | 'refused' | 'failed'
  readonly reason?: string
  /** The number of screens on the device. */
  readonly screens?: number
  readonly image?: ScreenView & { readonly data: string; readonly mimeType: 'image/jpeg' }
}
