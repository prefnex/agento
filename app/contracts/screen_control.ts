/** What the app reports about the device's system (P026 SCN-05). */
export const SCREEN_CONTROL_SUPPORT = ['ready', 'permission_required', 'unsupported'] as const

export type ScreenControlSupport = (typeof SCREEN_CONTROL_SUPPORT)[number]

/**
 * The app's reason for a command it stopped or didn't start because the user
 * touched the mouse or the keyboard (P026 SCN-13).
 */
export const USER_TOOK_OVER = 'user_took_over'

/** The app's reason for not choosing between the open windows of a program (DC-45). */
export const SEVERAL_WINDOWS = 'several_windows'

/** What the app says about the computer it runs on (P026 SCN-06). Never a name, a file or a program. */
export interface DeviceSystem {
  readonly os: string
  readonly version?: string
  readonly kernel?: string
  readonly arch?: string
  readonly desktop?: string
  readonly displayServer?: string
  readonly cpu?: string
  readonly cores?: number
  readonly memoryGb?: number
  readonly diskGb?: number
  readonly language?: string
}

export interface KnownComputer {
  readonly label: string
  readonly system: DeviceSystem
  /** The message came from the app on it. */
  readonly isHere: boolean
}

/** What a session does on the device: uses its screen (P026), or its files and commands (P027). */
export const DEVICE_SESSION_KINDS = ['screen', 'work'] as const

export type DeviceSessionKind = (typeof DEVICE_SESSION_KINDS)[number]

export interface ScreenControlDevice {
  readonly id: string
  readonly label: string
}

export interface ComputerWorkAvailability {
  readonly status: 'ready' | 'offline' | 'not_enabled'
  readonly devices: readonly ScreenControlDevice[]
}

/**
 * Whether the assistant can control a screen for this user now (SCN-02,
 * T306 DC-01..03), with the devices the answer is about.
 */
export type ScreenControlAvailability = (
  | {
      readonly status: 'ready' | 'offline' | 'permission_required' | 'unsupported' | 'not_enabled'
      readonly devices: readonly ScreenControlDevice[]
    }
  | { readonly status: 'no_app' | 'no_vision_model' }
) & {
  /** Turning it on is not enough: no model here reads images either (DC-03). */
  readonly needsVisionModel?: true
  readonly computers?: readonly KnownComputer[]
  /** Whether it can work with files and commands there (P027 WRK-06). */
  readonly work?: ComputerWorkAvailability
  /** What the assistant is doing on the user's computers meanwhile. */
  readonly sessions?: readonly {
    readonly kind: DeviceSessionKind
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
  /** Started by the system, not through the screen. The app finds it there by its name. */
  | {
      readonly type: 'open_app'
      readonly name: string
      /** A part of the title of the window that is meant, when it has several. */
      readonly window?: string
    }

/**
 * What the app does in a work session (T307 CW-10). A path is in the
 * session's folder unless it is absolute.
 */
export type WorkAction =
  /** The computer, the folder, its notes, skills, AI programs and MCP servers. */
  | { readonly type: 'look_around' }
  | { readonly type: 'list_files'; readonly path: string; readonly depth: number }
  | {
      readonly type: 'search_files'
      readonly path: string
      /** A regular expression in the text of files, or a part of their names. */
      readonly query: string
      readonly inNames: boolean
    }
  | {
      readonly type: 'read_file'
      readonly path: string
      readonly from: number
      readonly lines: number
    }
  | { readonly type: 'write_file'; readonly path: string; readonly content: string }
  | {
      readonly type: 'edit_file'
      readonly path: string
      readonly find: string
      readonly replace: string
      readonly all: boolean
    }
  | {
      readonly type: 'run'
      readonly command: string
      readonly folder?: string
      readonly wait: number
      /** Without the sandbox, once the user approved exactly this command (CW-14). */
      readonly outside: boolean
    }
  | { readonly type: 'check_process'; readonly process: string; readonly wait: number }
  | { readonly type: 'stop_process'; readonly process: string }
  | {
      readonly type: 'start_worker'
      readonly worker: string
      readonly task: string
      readonly folder?: string
      /** An earlier conversation of the same worker. */
      readonly conversation?: string
      readonly model?: string
    }
  | { readonly type: 'read_skill'; readonly name: string }
  | {
      readonly type: 'mcp_tools'
      readonly server: string
      /** The user allowed a server that came with the project's files (WRK-24). */
      readonly isApproved?: boolean
    }
  | {
      readonly type: 'mcp_call'
      readonly server: string
      readonly tool: string
      readonly args: Record<string, unknown>
      readonly isApproved?: boolean
    }
  | { readonly type: 'remember'; readonly note: string; readonly insteadOf?: number }
  | { readonly type: 'look_at_image'; readonly path: string }
  | { readonly type: 'open_program'; readonly name: string; readonly file?: string }

/** The last picture of a whole screen, which the coordinates belong to (DC-42). */
export interface ScreenView {
  readonly screen: number
  readonly width: number
  readonly height: number
}

/** Where a command is among the steps the assistant takes one after another (SCN-19). */
export interface StepGroup {
  /** From 0. */
  readonly index: number
  /** Never what is typed, only that something is. */
  readonly steps: readonly { readonly type: DeviceAction['type']; readonly note?: string }[]
}

export interface DeviceCommand {
  readonly id: string
  readonly sessionId: string
  /** When the session ends, in ISO 8601. */
  readonly expiresAt: string
  readonly action: DeviceAction | WorkAction
  readonly view: ScreenView | null
  /** Why the assistant does it, for the user who watches (P026 SCN-12). Kept nowhere. */
  readonly note?: string
  /** Shown to the same user, and kept nowhere either. Missing for a step by itself. */
  readonly group?: StepGroup
}

export interface DeviceCommandResult {
  /** `refused`: the app did nothing. `failed`: it tried, and may have done a part. */
  readonly status: 'done' | 'refused' | 'failed'
  readonly reason?: string
  /** The program in front, as its system names it: surer than a picture. */
  readonly window?: string
  /** The titles to choose from, one in a line, with `several_windows`. Kept nowhere. */
  readonly windows?: readonly string[]
  /** What a work action found or did, for the model. Kept nowhere (WRK-30). */
  readonly text?: string
  /** The session's folder on the device, and whether commands are kept inside it. */
  readonly folder?: string
  readonly sandboxed?: boolean
  /** The number of screens on the device. */
  readonly screens?: number
  readonly image?: ScreenView & { readonly data: string; readonly mimeType: 'image/jpeg' }
}
