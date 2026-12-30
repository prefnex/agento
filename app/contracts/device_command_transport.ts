import type { DeviceCommand, DeviceCommandResult } from '#contracts/screen_control'

/** Nothing about a command outlives this (T306 DC-21). */
export const DEVICE_COMMAND_TTL_MS = 60_000

/**
 * Carries one command to the app on a device and its result back (T306
 * DC-20..22). Commands may hold typed text and results hold pictures of the
 * screen, so both are encrypted, removed when read, and end by themselves.
 *
 * This abstract class is the container token (ARC-21). Production binds the
 * Redis implementation: the worker sends, and any web server answers the app.
 */
export abstract class DeviceCommandTransport {
  abstract send(deviceId: string, command: DeviceCommand): Promise<void>

  /** The app reads a command. Only the first read gets it. */
  abstract take(deviceId: string, commandId: string): Promise<DeviceCommand | null>

  /** Whether the result was still awaited. Only the first one is. */
  abstract answer(
    deviceId: string,
    commandId: string,
    result: DeviceCommandResult
  ): Promise<boolean>

  /**
   * Waits for the result. Null when none came in `timeoutMs`, or `isWanted`
   * said so; the command can no longer be read or answered after that.
   */
  abstract result(
    deviceId: string,
    commandId: string,
    timeoutMs: number,
    isWanted: () => Promise<boolean>
  ): Promise<DeviceCommandResult | null>
}
