import vine from '@vinejs/vine'
import type {
  AssistantTool,
  AssistantToolContext,
  AssistantToolTurn,
} from '#contracts/assistant_tool'
import type { ScreenControlDevice } from '#contracts/screen_control'
import { deviceNamed, nameOf, type SessionsResolver } from '#agent/tools/screen_control_tools'

export const WORK_ON_COMPUTER_TOOL_NAME = 'work_on_computer'

const MAX_GOAL_LENGTH = 4000
const MAX_FOLDER_LENGTH = 500

function readyDevices({
  screenControl,
}: Pick<AssistantToolTurn, 'screenControl'>): readonly ScreenControlDevice[] {
  return screenControl?.work?.status === 'ready' ? screenControl.work.devices : []
}

/** Asks for a work session and starts it once approved (P027 WRK-02, T307 CW-02). */
/** A bare name would land somewhere the user did not mean. */
const FULL_PATH = /^(?:[~/]|[A-Za-z]:[\\/])/

export class WorkOnComputerTool implements AssistantTool {
  name = WORK_ON_COMPUTER_TOOL_NAME
  description =
    "Work on the user's computer without its screen: find, read, write and edit files, run commands, write and test code, make or edit PDF files, presentations and documents, lead other AI programs installed there (Claude Code, Codex, Gemini and others), and use its skills and MCP servers. The user approves each session first, and it then works on its own until it is done."
  sensitive = true
  execution = 'inline' as const
  parametersSchema = this.schemaFor([])
  parametersValidator = vine.create({
    goal: vine.string().trim().minLength(1).maxLength(MAX_GOAL_LENGTH),
    device: vine.string().maxLength(200),
    folder: vine.string().trim().maxLength(MAX_FOLDER_LENGTH).regex(FULL_PATH).optional(),
  })

  constructor(private resolveSessions: SessionsResolver) {}

  isAvailable(turn: AssistantToolTurn): boolean {
    return readyDevices(turn).length > 0
  }

  parametersSchemaFor(turn: AssistantToolTurn) {
    return this.schemaFor(readyDevices(turn))
  }

  promptHint(turn: AssistantToolTurn): string {
    const several = readyDevices(turn).length > 1
    return (
      `When the user asks for something on their computer that needs files, commands, code, documents, ` +
      `other AI programs, skills or MCP servers, or asks what is installed there, call ${this.name} ` +
      `with everything it needs in "goal", because the session does not see this chat. Only for what ` +
      `needs the mouse or the look of a program, use the screen instead. ` +
      (several
        ? `More than one device is available: unless the user said which one, ask them first and do not call it. `
        : '') +
      `Do not ask for details that the session can find or decide. Its result only says that the ` +
      `session started: never say the work is done. The session writes its own result in the chat when it ends.`
    )
  }

  async execute(ctx: AssistantToolContext, args: Record<string, unknown>) {
    if (ctx.approved !== true) {
      return { outcome: 'not_started', reason: 'approval_required' }
    }
    const device = deviceNamed(String(args.device), readyDevices(ctx))
    if (!device) {
      return { outcome: 'not_started', reason: 'device_not_available' }
    }
    const sessions = await this.resolveSessions()
    const folder = typeof args.folder === 'string' ? args.folder.trim() : ''
    const session = await sessions.start(
      { userId: ctx.userId, via: 'channel' },
      {
        kind: 'work',
        deviceId: device.id,
        goal: String(args.goal),
        folder: folder || null,
        conversationId: ctx.conversationId,
      }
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
            "What to do, complete and exact, in the user's language: what the user asked for and every detail they gave, with nothing added. No plan, no rules of safety and no way of working: the session has its own. The user reads it before approving, so keep it as short as the request. Never a password or a key.",
        },
        device: {
          type: 'string',
          ...(devices.length > 0 ? { enum: devices.map((each) => nameOf(each, devices)) } : {}),
          description: 'The device to work on.',
        },
        folder: {
          type: 'string',
          maxLength: MAX_FOLDER_LENGTH,
          description:
            'The folder of an existing project, only when the user named one or it is known: a full path, or one from ~. For anything else leave it out: the app then makes a new folder for this work, inside Documents/Agento.',
        },
      },
      required: ['goal', 'device'],
      additionalProperties: false,
    }
  }
}
