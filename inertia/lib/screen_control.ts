import type { Data } from '@generated/data'

export type ScreenControlSupport = NonNullable<
  Data.Settings.SecuritySettings['devices'][number]['screenControlSupport']
>

/**
 * Screen control of the device this page runs on (P026 SCN-01). A browser
 * can't control a screen, so here there is none: the desktop app replaces
 * this module with its own.
 */
export async function readScreenControlSupport(): Promise<ScreenControlSupport | null> {
  return null
}

export async function saveScreenControl(
  _enabled: boolean,
  _support: ScreenControlSupport
): Promise<void> {
  throw new Error('Screen control is changed from the desktop app')
}

/** Files and commands on this device (P027 WRK-01), with a switch of their own. */
export async function saveComputerWork(
  _enabled: boolean,
  _support: ScreenControlSupport
): Promise<void> {
  throw new Error('It is changed from the desktop app')
}

/** Opens the system's own settings, where the user allows what is missing. */
export async function openScreenControlPermissions(): Promise<void> {
  throw new Error('Screen control is changed from the desktop app')
}
