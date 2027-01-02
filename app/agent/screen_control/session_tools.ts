import vine from '@vinejs/vine'
import type { AiToolDefinition } from '#contracts/ai_gateway'
import type { ToolExecutionKind } from '#contracts/assistant_tool'
import type { DeviceAction, ScreenView } from '#contracts/screen_control'

/** What the loop does with a call: an action on the device, or a word to the session. */
export type SessionStep =
  | { readonly kind: 'device'; readonly action: DeviceAction; readonly note?: string }
  | { readonly kind: 'need_user'; readonly message: string }
  | { readonly kind: 'pause'; readonly seconds: number }
  | { readonly kind: 'done'; readonly success: boolean; readonly summary: string }

interface SessionTool {
  readonly definition: AiToolDefinition
  /** T306 DC-12. The other two never leave the worker. */
  readonly execution: Extract<ToolExecutionKind, 'device' | 'inline'>
  /** Throws on invalid arguments. */
  readonly read: (args: Record<string, unknown>) => Promise<SessionStep>
}

const KEY_NAMES = [
  'ctrl',
  'alt',
  'shift',
  'meta',
  'enter',
  'tab',
  'escape',
  'space',
  'backspace',
  'delete',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'page_up',
  'page_down',
  ...Array.from({ length: 12 }, (_, index) => `f${index + 1}`),
]
/** The names models use for the same keys. */
const OTHER_NAMES: Record<string, string> = {
  control: 'ctrl',
  option: 'alt',
  super: 'meta',
  win: 'meta',
  windows: 'meta',
  cmd: 'meta',
  command: 'meta',
  return: 'enter',
  esc: 'escape',
  del: 'delete',
  pageup: 'page_up',
  pagedown: 'page_down',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
}
const KEY = new RegExp(`^(?:${KEY_NAMES.join('|')}|[^\\s\\p{C}])$`, 'u')

/** `Return` and `Super` are keys too. A single character stays as it is. */
function keyName(name: unknown): unknown {
  if (typeof name !== 'string' || [...name].length === 1) {
    return name
  }
  const plain = name.trim().toLowerCase()
  return OTHER_NAMES[plain] ?? plain
}

const MAX_TYPED_CHARACTERS = 2000
/** The device waits this long at most; a longer wait is the loop's. */
export const DEVICE_WAIT_SECONDS = 10
/** "Write it after 3 minutes": still inside one session. */
const MAX_WAIT_SECONDS = 600

const x = { type: 'integer', description: 'Pixels from the left of the last whole screenshot.' }
const y = { type: 'integer', description: 'Pixels from the top of the last whole screenshot.' }
const pixel = () => vine.number().min(0).max(10_000)
const point = { x: pixel(), y: pixel() }

const directions = ['up', 'down', 'left', 'right'] as const
const buttons = ['left', 'middle', 'right'] as const

const screenshotArgs = vine.create({ screen: vine.number().min(1).max(16).optional() })
const zoomArgs = vine.create({ ...point, width: pixel(), height: pixel() })
const moveArgs = vine.create(point)
const clickArgs = vine.create({
  ...point,
  button: vine.enum(buttons).optional(),
  count: vine.number().min(1).max(3).optional(),
})
const dragArgs = vine.create({ ...point, toX: pixel(), toY: pixel() })
const scrollArgs = vine.create({
  ...point,
  direction: vine.enum(directions),
  amount: vine.number().min(1).max(20).optional(),
})
const typeArgs = vine.create({ text: vine.string().minLength(1).maxLength(MAX_TYPED_CHARACTERS) })
const pressArgs = vine.create({
  keys: vine.array(vine.string().regex(KEY)).minLength(1).maxLength(4),
})
const waitArgs = vine.create({ seconds: vine.number().min(1).max(MAX_WAIT_SECONDS) })
const openAppArgs = vine.create({
  name: vine.string().trim().minLength(1).maxLength(80),
  window: vine.string().trim().maxLength(200).optional(),
})
const needUserArgs = vine.create({ message: vine.string().trim().minLength(1).maxLength(500) })
const doneArgs = vine.create({
  success: vine.boolean(),
  summary: vine.string().trim().minLength(1).maxLength(2000),
})

function object(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false }
}

/** The user reads it on the screen while the step runs. */
const MAX_NOTE = 120
const note = {
  type: 'string',
  maxLength: MAX_NOTE,
  description:
    'What you do now, for the user who watches, in their language: at most 8 words, sure and plain ("Saving it as notes.md"). Never a text you type.',
}

function readNote(value: unknown): string | undefined {
  const line = typeof value === 'string' ? value.replace(/[\s\p{C}]+/gu, ' ').trim() : ''
  return line ? line.slice(0, MAX_NOTE) : undefined
}

function tool(
  name: string,
  description: string,
  parametersSchema: Record<string, unknown>,
  read: SessionTool['read'],
  execution: SessionTool['execution'] = 'device'
): SessionTool {
  if (execution !== 'device') {
    return { definition: { name, description, parametersSchema }, execution, read }
  }
  const schema = parametersSchema as { properties: object; required: string[] }
  return {
    definition: {
      name,
      description,
      parametersSchema: {
        ...schema,
        properties: { note, ...schema.properties },
        required: ['note', ...schema.required],
      },
    },
    execution,
    read,
  }
}

const device = (action: DeviceAction): SessionStep => ({ kind: 'device', action })
const { round } = Math

/** Everything the model can do inside a session, and nothing else (T306 DC-11). */
const SESSION_TOOLS: readonly SessionTool[] = [
  tool(
    'screenshot',
    'Look at a whole screen again. You already get the screen after your last action.',
    object({ screen: { type: 'integer', description: 'The screen number, from 1.' } }, []),
    async (args) => {
      const { screen } = await screenshotArgs.validate(args)
      return device({
        type: 'screenshot',
        screen: screen === undefined ? undefined : round(screen),
      })
    }
  ),
  tool(
    'zoom',
    'See one area of the screen in full detail, to read small text. Coordinates still belong to the whole screenshot.',
    object({ x, y, width: { type: 'integer' }, height: { type: 'integer' } }),
    async (args) => {
      const area = await zoomArgs.validate(args)
      return device({
        type: 'zoom',
        x: round(area.x),
        y: round(area.y),
        width: Math.max(1, round(area.width)),
        height: Math.max(1, round(area.height)),
      })
    }
  ),
  tool('move', 'Move the mouse without clicking.', object({ x, y }), async (args) => {
    const to = await moveArgs.validate(args)
    return device({ type: 'move', x: round(to.x), y: round(to.y) })
  }),
  tool(
    'click',
    'Click at a point.',
    object(
      {
        x,
        y,
        button: { type: 'string', enum: buttons, description: 'left by default.' },
        count: { type: 'integer', description: '2 for a double click. 1 by default.' },
      },
      ['x', 'y']
    ),
    async (args) => {
      const click = await clickArgs.validate(args)
      return device({
        type: 'click',
        x: round(click.x),
        y: round(click.y),
        button: click.button ?? 'left',
        count: round(click.count ?? 1),
      })
    }
  ),
  tool(
    'drag',
    'Hold the left button at a point and release it at another.',
    object({ x, y, toX: x, toY: y }),
    async (args) => {
      const drag = await dragArgs.validate(args)
      return device({
        type: 'drag',
        x: round(drag.x),
        y: round(drag.y),
        toX: round(drag.toX),
        toY: round(drag.toY),
      })
    }
  ),
  tool(
    'scroll',
    'Scroll at a point.',
    object(
      {
        x,
        y,
        direction: { type: 'string', enum: directions },
        amount: { type: 'integer', description: 'Wheel steps, 3 by default.' },
      },
      ['x', 'y', 'direction']
    ),
    async (args) => {
      const scroll = await scrollArgs.validate(args)
      return device({
        type: 'scroll',
        x: round(scroll.x),
        y: round(scroll.y),
        direction: scroll.direction,
        amount: round(scroll.amount ?? 3),
      })
    }
  ),
  tool(
    'type',
    'Type text where the keyboard focus is. Click the field first. Never a password, a sign-in code or card details.',
    object({ text: { type: 'string', maxLength: MAX_TYPED_CHARACTERS } }),
    async (args) => {
      const { text } = await typeArgs.validate(args)
      return device({ type: 'type', text })
    }
  ),
  tool(
    'press',
    `Press one key, or several together as a shortcut (["ctrl", "l"]). A key is a single character or one of: ${KEY_NAMES.join(', ')}. meta is Command on macOS and the Windows key elsewhere.`,
    object({ keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 } }),
    async (args) => {
      const { keys } = await pressArgs.validate({
        keys: Array.isArray(args.keys) ? args.keys.map(keyName) : args.keys,
      })
      return device({ type: 'press', keys })
    }
  ),
  tool(
    'wait',
    `Wait: 1 to 3 seconds for something to load, or the whole time in one call when the user asked for a delay (180 for "after 3 minutes"). Then the screen is shown again.`,
    object({ seconds: { type: 'integer', minimum: 1, maximum: MAX_WAIT_SECONDS } }),
    async (args) => {
      const { seconds } = await waitArgs.validate(args)
      return seconds > DEVICE_WAIT_SECONDS
        ? { kind: 'pause', seconds }
        : device({ type: 'wait', seconds })
    }
  ),
  tool(
    'open_app',
    'Bring a program to the front by its name: its open window when there is one, otherwise it is started. Use this first whenever a program is needed: it is faster and surer than looking for an icon. It may still be loading in the screenshot: then wait.',
    object(
      {
        name: { type: 'string', description: 'Its full name, such as "Visual Studio Code".' },
        window: {
          type: 'string',
          description:
            'Only after "several_windows": the title of the one the request means, from the list.',
        },
      },
      ['name']
    ),
    async (args) => {
      const { name, window } = await openAppArgs.validate(args)
      return device({ type: 'open_app', name, ...(window ? { window } : {}) })
    }
  ),
  tool(
    'need_user',
    'Pause and ask the user to do something only they may do on the screen: type a password, a sign-in code or card details, solve a captcha, or choose between the open windows of a program. You see nothing until they continue.',
    object({ message: { type: 'string', description: "What to do, in the user's language." } }),
    async (args) => {
      const { message } = await needUserArgs.validate(args)
      return { kind: 'need_user', message }
    },
    'inline'
  ),
  tool(
    'done',
    'End the session, when what was asked for is on the screen or can not be done. Someone else checks the screen before success is accepted.',
    object({
      success: { type: 'boolean', description: 'Whether you saw that all of it was done.' },
      summary: {
        type: 'string',
        description:
          "What you did, or why it could not be done, for the user, in the user's language.",
      },
    }),
    async (args) => ({ kind: 'done', ...(await doneArgs.validate(args)) }),
    'inline'
  ),
]

const byName = new Map(SESSION_TOOLS.map((entry) => [entry.definition.name, entry]))

export const sessionToolDefinitions = SESSION_TOOLS.map(({ definition }) => definition)

/** The step a call asks for, or why it can't be one. */
export async function readSessionStep(
  call: { name: string; args: Record<string, unknown> },
  view: ScreenView | null
): Promise<SessionStep | { kind: 'invalid'; error: string }> {
  const found = byName.get(call.name)
  if (!found) {
    return { kind: 'invalid', error: 'unknown_tool' }
  }
  let step: SessionStep
  try {
    step = await found.read(call.args)
  } catch {
    return {
      kind: 'invalid',
      error: `invalid_arguments: ${call.name} takes ${JSON.stringify(found.definition.parametersSchema.properties)}`,
    }
  }
  if (step.kind === 'device') {
    step = { ...step, note: readNote(call.args.note) }
  }
  return step.kind === 'device' && !isOnScreen(step.action, view)
    ? {
        kind: 'invalid',
        error: `outside_the_screenshot${view ? `: it is ${view.width}x${view.height} pixels` : ''}`,
      }
    : step
}

function isOnScreen(action: DeviceAction, view: ScreenView | null): boolean {
  if (!('x' in action)) {
    return true
  }
  const inside = (left: number, top: number) =>
    view !== null && left < view.width && top < view.height
  return inside(action.x, action.y) && (action.type !== 'drag' || inside(action.toX, action.toY))
}
