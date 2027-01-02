/**
 * What the assistant did for one message (P005 ACC-52, ACC-53): its steps in
 * order, with the thinking between them. No tool input or result, no picture
 * of a screen and no typed text is ever in it.
 */
export interface MessageWork {
  /** A turn of the chat, or a session on the user's computer (P026). */
  readonly source: WorkSource
  readonly status: 'running' | 'done' | 'failed' | 'stopped'
  readonly seconds: number
  readonly steps: readonly WorkStep[]
}

export type WorkSource = 'turn' | 'screen' | 'work'

export interface WorkStep {
  readonly kind: 'thinking' | 'tool' | 'device'
  /** The tool or the device action. Null while thinking. */
  readonly name: string | null
  /** The thinking itself, or why a device action was taken. */
  readonly detail: string | null
  /** How much was typed: never what (DC-21). */
  readonly characters?: number
  readonly status: 'running' | 'done' | 'failed'
  /** Null while it runs. */
  readonly seconds: number | null
}
