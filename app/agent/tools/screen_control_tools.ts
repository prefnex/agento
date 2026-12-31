import app from '@adonisjs/core/services/app'
import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
} from '#contracts/assistant_tool'
import type { ScreenControlAvailability, ScreenControlDevice } from '#contracts/screen_control'
import ConversationService from '#services/conversations/conversation_service'
import ScreenControlSessionService from '#services/screen_control/screen_control_session_service'

export const CONTROL_COMPUTER_TOOL_NAME = 'control_computer'
export const STOP_SCREEN_CONTROL_TOOL_NAME = 'stop_screen_control'
export const OFFER_SCREEN_CONTROL_TOOL_NAME = 'offer_screen_control'
export const OFFER_COMPUTER_WORK_TOOL_NAME = 'offer_computer_work'

const MAX_GOAL_LENGTH = 500

export type SessionsResolver = () => Promise<Pick<ScreenControlSessionService, 'start' | 'stopAll'>>

export function resolveScreenControlSessionsFromContainer() {
  return app.container.make(ScreenControlSessionService)
}

type ConversationsResolver = () => Promise<Pick<ConversationService, 'appendMessage'>>

export function resolveConversationsFromContainer() {
  return app.container.make(ConversationService)
}

function readyDevices(state?: ScreenControlAvailability): readonly ScreenControlDevice[] {
  return state?.status === 'ready' ? state.devices : []
}

/**
 * The device's name, which the model picks and the user reads in the
 * approval. Two devices can have one label; the end of the id tells them apart.
 */
export function nameOf(
  device: ScreenControlDevice,
  devices: readonly ScreenControlDevice[]
): string {
  const isAlone = devices.filter(({ label }) => label === device.label).length === 1
  return isAlone ? device.label : fullNameOf(device)
}

function fullNameOf({ id, label }: ScreenControlDevice): string {
  return `${label} (${id.slice(-4)})`
}

/** The one device with this name. Null when it is gone, or the name now fits two. */
export function deviceNamed(name: string, devices: readonly ScreenControlDevice[]) {
  const found = devices.filter((device) => device.label === name || fullNameOf(device) === name)
  return found.length === 1 ? found[0] : null
}

/** Asks for a screen control session and starts it once approved (SCN-10, T306 DC-01, DC-10). */
export class ControlComputerTool implements AssistantTool {
  name = CONTROL_COMPUTER_TOOL_NAME
  description =
    "See and use the user's computer: its screen, mouse and keyboard. The user approves each session first, and it then works on its own until it is done."
  sensitive = true
  execution = 'inline' as const
  parametersSchema = this.schemaFor([])
  parametersValidator = vine.create({
    goal: vine.string().trim().minLength(1).maxLength(MAX_GOAL_LENGTH),
    device: vine.string().maxLength(200),
  })

  constructor(private resolveSessions: SessionsResolver) {}

  isAvailable(turn: AssistantToolTurn): boolean {
    return readyDevices(turn.screenControl).length > 0
  }

  parametersSchemaFor(turn: AssistantToolTurn) {
    return this.schemaFor(readyDevices(turn.screenControl))
  }

  promptHint(turn: AssistantToolTurn): string {
    const several = readyDevices(turn.screenControl).length > 1
    return (
      `When the user asks for something to be done or seen on their computer, call ` +
      `${this.name} with everything it needs in "goal", because the session does not see this chat: ` +
      `the program by its full name, the exact text to write, whether to use the window that is ` +
      `already open, and any delay (up to 10 minutes, the session waits by itself). ` +
      (several
        ? `More than one device is available: unless the user said which one, ask them first and do not call it. `
        : '') +
      `Its result only says that the session started: never say the work is done. The session ` +
      `writes its own result in the chat when it ends.`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>) {
    if (ctx.approved !== true) {
      return { outcome: 'not_started', reason: 'approval_required' }
    }
    const device = deviceNamed(String(args.device), readyDevices(ctx.screenControl))
    if (!device) {
      return { outcome: 'not_started', reason: 'device_not_available' }
    }
    const sessions = await this.resolveSessions()
    const session = await sessions.start(
      { userId: ctx.userId, via: 'channel' },
      { deviceId: device.id, goal: String(args.goal), conversationId: ctx.conversationId }
    )
    return session
      ? { outcome: 'started', note: 'Tell the user it started and how to stop it: here or there.' }
      : { outcome: 'not_started', reason: 'another_session_is_running_on_it' }
  }

  private schemaFor(devices: readonly ScreenControlDevice[]): Record<string, unknown> {
    return {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          maxLength: MAX_GOAL_LENGTH,
          description:
            "What to do on the computer, complete and exact, in the user's language. The user reads it before approving. Never a password or a code.",
        },
        device: {
          type: 'string',
          ...(devices.length > 0 ? { enum: devices.map((each) => nameOf(each, devices)) } : {}),
          description: 'The device to control.',
        },
      },
      required: ['goal', 'device'],
      additionalProperties: false,
    }
  }
}

/** Ends the running session when the user says stop in the chat (T306 DC-10). */
export class StopScreenControlTool implements AssistantTool {
  name = STOP_SCREEN_CONTROL_TOOL_NAME
  description = 'Stop what you are doing on the computer now, on its screen or with its files.'
  sensitive = false
  neverAsks = true
  execution = 'inline' as const
  parametersSchema = { type: 'object', properties: {}, additionalProperties: false }
  parametersValidator = vine.create({})

  constructor(private resolveSessions: SessionsResolver) {}

  isAvailable(turn: AssistantToolTurn): boolean {
    const { screenControl } = turn
    return (
      readyDevices(screenControl).length > 0 ||
      screenControl?.work?.status === 'ready' ||
      (screenControl?.sessions?.length ?? 0) > 0
    )
  }

  promptHint(): string {
    return `When the user asks you to stop while a computer session runs, call ${this.name} at once.`
  }

  async execute(ctx: AssistantToolContext) {
    const sessions = await this.resolveSessions()
    const stopped = await sessions.stopAll(ctx.userId)
    return { outcome: stopped > 0 ? 'stopped' : 'nothing_was_running' }
  }
}

/** Shows the card that turns one of the two on, instead of a refusal (SCN-02, WRK-06). */
abstract class OfferTool implements AssistantTool {
  abstract name: string
  abstract description: string
  protected abstract card: 'screen_control_offer' | 'computer_work_offer'
  /** What the user asks for when it is time to offer. */
  protected abstract when: string
  sensitive = false
  neverAsks = true
  execution = 'inline' as const
  parametersSchema = { type: 'object', properties: {}, additionalProperties: false }
  parametersValidator = vine.create({})

  constructor(private resolveConversations: ConversationsResolver) {}

  /** The devices where it is off, or null when there is nothing to offer. */
  protected abstract devicesOff(
    state?: ScreenControlAvailability
  ): readonly ScreenControlDevice[] | null

  isAvailable(turn: AssistantToolTurn): boolean {
    return this.devicesOff(turn.screenControl) !== null
  }

  promptHint(): string {
    return (
      `When the user asks for ${this.when}, or whether you can, ` +
      `call ${this.name} at once. Never answer that you have no access to the computer.`
    )
  }

  async execute(ctx: AssistantToolContext) {
    const devices = this.devicesOff(ctx.screenControl)
    if (!devices) {
      return { outcome: 'not_shown', reason: 'it_is_not_turned_off' }
    }
    const conversations = await this.resolveConversations()
    await conversations.appendMessage(
      { userId: ctx.userId, via: 'channel' },
      {
        conversationId: ctx.conversationId,
        role: 'assistant',
        inputType: 'text',
        content: null,
        card: { type: this.card, id: devices[0].id },
      }
    )
    return {
      outcome: 'shown',
      note: 'Say in one short sentence that it is off, that the button in the Agento app on that computer turns it on, and to ask again after that.',
    }
  }
}

export class OfferScreenControlTool extends OfferTool {
  name = OFFER_SCREEN_CONTROL_TOOL_NAME
  description =
    'Show the user a button that lets you see and use the screen of their computer. It is turned off now, so this is the first step for anything on their screen: opening a program, seeing the screen, using the mouse or the keyboard.'
  protected card = 'screen_control_offer' as const
  protected when = 'something to be seen or done on the screen of their computer'

  protected devicesOff(state?: ScreenControlAvailability) {
    return state?.status === 'not_enabled' ? state.devices : null
  }
}

export class OfferComputerWorkTool extends OfferTool {
  name = OFFER_COMPUTER_WORK_TOOL_NAME
  description =
    'Show the user a button that lets you work with files and commands on their computer. It is turned off now, so this is the first step for finding or changing files there, running commands, writing code, making documents, or using the AI programs, skills and MCP servers on it.'
  protected card = 'computer_work_offer' as const
  protected when = 'work with files, commands, code, documents or AI programs on their computer'

  protected devicesOff(state?: ScreenControlAvailability) {
    return state?.work?.status === 'not_enabled' ? state.work.devices : null
  }
}
