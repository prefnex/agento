import vine from '@vinejs/vine'
import type { AiToolDefinition } from '#contracts/ai_gateway'
import type { WorkAction } from '#contracts/screen_control'

/** What the loop does with a call. */
export type WorkStep =
  | { readonly kind: 'device'; readonly action: WorkAction; readonly note?: string }
  | { readonly kind: 'image'; readonly paths: string[]; readonly question?: string }
  | { readonly kind: 'need_user'; readonly message: string }
  | { readonly kind: 'done'; readonly success: boolean; readonly summary: string }

type Args = Record<string, unknown>

interface WorkTool {
  readonly definition: AiToolDefinition
  /** Throws on invalid arguments. */
  readonly read: (args: Args) => Promise<WorkStep>
}

/** The app answers within this, or lets it go on in the background (T307 CW-11). */
export const MAX_WAIT_SECONDS = 40
const DEFAULT_WAIT_SECONDS = 20
const MAX_COMMAND = 8000
const MAX_CONTENT = 200_000
const MAX_TASK = 12_000

const path = () => vine.string().trim().minLength(1).maxLength(1000)
const name = () => vine.string().trim().minLength(1).maxLength(200)
const wait = () => vine.number().min(0).max(MAX_WAIT_SECONDS).optional()

const listArgs = vine.create({
  path: path().optional(),
  depth: vine.number().min(1).max(5).optional(),
})
const searchArgs = vine.create({
  query: vine.string().minLength(1).maxLength(500),
  path: path().optional(),
  inNames: vine.boolean().optional(),
})
const readArgs = vine.create({
  path: path(),
  from: vine.number().min(1).optional(),
  lines: vine.number().min(1).max(3000).optional(),
})
const writeArgs = vine.create({ path: path(), content: vine.string().maxLength(MAX_CONTENT) })
const editArgs = vine.create({
  path: path(),
  find: vine.string().minLength(1).maxLength(MAX_CONTENT),
  replace: vine.string().maxLength(MAX_CONTENT),
  all: vine.boolean().optional(),
})
const runArgs = vine.create({
  command: vine.string().trim().minLength(1).maxLength(MAX_COMMAND),
  folder: path().optional(),
  wait: wait(),
  outside: vine.boolean().optional(),
})
const checkArgs = vine.create({ process: name(), wait: wait() })
const processArgs = vine.create({ process: name() })
const workerArgs = vine.create({
  worker: vine.string().regex(/^[a-z][a-z0-9_-]{0,40}$/),
  task: vine.string().trim().minLength(1).maxLength(MAX_TASK),
  folder: path().optional(),
  conversation: vine
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/)
    .optional(),
  model: vine
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/)
    .optional(),
})
const skillArgs = vine.create({ name: name() })
const serverArgs = vine.create({ server: name() })
const callArgs = vine.create({ server: name(), tool: name() })
const rememberArgs = vine.create({
  note: vine.string().trim().minLength(1).maxLength(500),
  insteadOf: vine.number().min(1).max(100).optional(),
})
/** Looked at together, which a whole short document fits in. */
const MAX_PICTURES = 8
const imageArgs = vine.create({
  paths: vine.array(path()).minLength(1).maxLength(MAX_PICTURES),
  question: vine.string().trim().minLength(1).maxLength(1000).optional(),
})
const programArgs = vine.create({
  name: vine.string().trim().minLength(1).maxLength(80),
  file: vine.string().trim().minLength(1).maxLength(1000).optional(),
})
const needUserArgs = vine.create({ message: vine.string().trim().minLength(1).maxLength(1000) })
const doneArgs = vine.create({
  success: vine.boolean(),
  summary: vine.string().trim().minLength(1).maxLength(4000),
})

const text = (description: string) => ({ type: 'string', description })
const PATH = text('Relative to the session folder, or absolute.')
const WAIT = {
  type: 'integer',
  minimum: 0,
  maximum: MAX_WAIT_SECONDS,
  description: `Seconds to wait for it to finish, ${DEFAULT_WAIT_SECONDS} by default. After that it goes on in the background, and you follow it with check_process.`,
}

const MAX_NOTE = 120
const NOTE = {
  type: 'string',
  maxLength: MAX_NOTE,
  description:
    "What you do now and why, in one short sentence for the user who watches, in the user's language.",
}

function readNote(value: unknown): string | undefined {
  const line = typeof value === 'string' ? value.replace(/[\s\p{C}]+/gu, ' ').trim() : ''
  return line ? line.slice(0, MAX_NOTE) : undefined
}

function tool(
  toolName: string,
  description: string,
  properties: Record<string, unknown>,
  optional: readonly string[],
  read: WorkTool['read']
): WorkTool {
  const all = { note: NOTE, ...properties }
  return {
    definition: {
      name: toolName,
      description,
      parametersSchema: {
        type: 'object',
        properties: all,
        required: Object.keys(all).filter((key) => !optional.includes(key)),
        additionalProperties: false,
      },
    },
    read,
  }
}

const device = (action: WorkAction): WorkStep => ({ kind: 'device', action })
const whole = Math.round

/** Everything the model can do in a work session, and nothing else (T307 CW-10). */
const WORK_TOOLS: readonly WorkTool[] = [
  tool(
    'list_files',
    'List a folder. Folders that tools make, such as node_modules, are left out.',
    { path: PATH, depth: { type: 'integer', minimum: 1, maximum: 5 } },
    ['path', 'depth'],
    async (args) => {
      const list = await listArgs.validate(args)
      return device({ type: 'list_files', path: list.path ?? '.', depth: whole(list.depth ?? 2) })
    }
  ),
  tool(
    'search_files',
    'Search the text of files with a regular expression, or their names. Works on any folder of the computer, not only the session folder.',
    {
      query: text('A regular expression. With inNames, a part of the name.'),
      path: PATH,
      inNames: { type: 'boolean' },
    },
    ['path', 'inNames'],
    async (args) => {
      const search = await searchArgs.validate(args)
      return device({
        type: 'search_files',
        query: search.query,
        path: search.path ?? '.',
        inNames: search.inNames ?? false,
      })
    }
  ),
  tool(
    'read_file',
    'Read a text file, with line numbers that are not part of it. A PDF gives its text.',
    {
      path: PATH,
      from: { type: 'integer', description: 'The first line, 1 by default.' },
      lines: { type: 'integer', description: 'How many, 800 by default.' },
    },
    ['from', 'lines'],
    async (args) => {
      const read = await readArgs.validate(args)
      return device({
        type: 'read_file',
        path: read.path,
        from: whole(read.from ?? 1),
        lines: whole(read.lines ?? 800),
      })
    }
  ),
  tool(
    'write_file',
    'Create a text file, or replace all of one you have read. Only in the session folder. Missing folders are made.',
    { path: PATH, content: { type: 'string', maxLength: MAX_CONTENT } },
    [],
    async (args) => device({ type: 'write_file', ...(await writeArgs.validate(args)) })
  ),
  tool(
    'edit_file',
    'Replace an exact piece of a text file. It must be there once, unless all is true. Only in the session folder.',
    {
      path: PATH,
      find: text('The exact text, with its spaces and line breaks, and without line numbers.'),
      replace: text('What takes its place.'),
      all: { type: 'boolean', description: 'Replace every occurrence.' },
    },
    ['all'],
    async (args) => {
      const edit = await editArgs.validate(args)
      return device({ type: 'edit_file', ...edit, all: edit.all ?? false })
    }
  ),
  tool(
    'run',
    'Run a shell command in the session folder. Nobody can answer its questions, so give it every option it needs. It can write only in that folder, and cannot see passwords or sign-ins.',
    {
      command: { type: 'string', maxLength: MAX_COMMAND },
      folder: text('Where to run it, when it is not the session folder.'),
      wait: WAIT,
      outside: {
        type: 'boolean',
        description:
          'Run it without those limits. The user has to approve it, so only when it cannot work otherwise, such as git push.',
      },
    },
    ['folder', 'wait', 'outside'],
    async (args) => {
      const run = await runArgs.validate(args)
      return device({
        type: 'run',
        command: run.command,
        ...(run.folder ? { folder: run.folder } : {}),
        wait: whole(run.wait ?? DEFAULT_WAIT_SECONDS),
        outside: run.outside ?? false,
      })
    }
  ),
  tool(
    'check_process',
    'Read what a process or an AI worker wrote since the last look, and whether it still runs.',
    { process: text('Its id, such as p2.'), wait: WAIT },
    ['wait'],
    async (args) => {
      const check = await checkArgs.validate(args)
      return device({
        type: 'check_process',
        process: check.process,
        wait: whole(check.wait ?? DEFAULT_WAIT_SECONDS),
      })
    }
  ),
  tool(
    'stop_process',
    'Stop a process or an AI worker that you started.',
    { process: text('Its id, such as p2.') },
    [],
    async (args) => device({ type: 'stop_process', ...(await processArgs.validate(args)) })
  ),
  tool(
    'start_worker',
    'Give a task to another AI program that is installed on the computer. It sees nothing of this conversation. It works in the background: follow it with check_process, then check its work yourself.',
    {
      worker: text('One of the AI programs listed for this computer, such as claude.'),
      task: {
        type: 'string',
        maxLength: MAX_TASK,
        description:
          'Everything it needs: the goal, the files, the rules to keep, what not to touch, how to test, and what to report.',
      },
      folder: text('Where it works, when it is not the session folder.'),
      conversation: text('To go on with an earlier task of the same worker: its conversation id.'),
      model: text('Only when the user asked for one.'),
    },
    ['folder', 'conversation', 'model'],
    async (args) => device({ type: 'start_worker', ...(await workerArgs.validate(args)) })
  ),
  tool(
    'read_skill',
    'Read a skill: instructions on how to do one kind of work well. Do it before that kind of work.',
    { name: text('Its name, as listed.') },
    [],
    async (args) => device({ type: 'read_skill', ...(await skillArgs.validate(args)) })
  ),
  tool(
    'mcp_tools',
    'Connect to an MCP server that is set up on the computer, and list its tools.',
    { server: text('Its name, as listed.') },
    [],
    async (args) => device({ type: 'mcp_tools', ...(await serverArgs.validate(args)) })
  ),
  tool(
    'mcp_call',
    'Call a tool of an MCP server. List its tools first.',
    { server: text('Its name.'), tool: text('The tool.'), args: { type: 'object' } },
    ['args'],
    async (args) => {
      const call = await callArgs.validate(args)
      const given = args.args
      return device({
        type: 'mcp_call',
        ...call,
        args: given && typeof given === 'object' && !Array.isArray(given) ? (given as Args) : {},
      })
    }
  ),
  tool(
    'remember',
    'Keep one short fact about this project for later sessions in it: how to run or test it, or a decision and its reason. Never a secret, and never what the files already say clearly.',
    {
      text: text('The fact, in one or two sentences.'),
      insteadOf: {
        type: 'integer',
        description: 'The number of an older note that this replaces.',
      },
    },
    ['insteadOf'],
    async (args) => {
      const kept = await rememberArgs.validate({ note: args.text, insteadOf: args.insteadOf })
      return device({ type: 'remember', ...kept })
    }
  ),
  tool(
    'look_at_image',
    'Have picture files looked at by a careful pair of eyes: pages you rendered, slides, screenshots. It lists the faults it sees in each one, and answers your question if you have one. Give all the pages at once.',
    {
      paths: {
        type: 'array',
        items: PATH,
        minItems: 1,
        maxItems: MAX_PICTURES,
        description: 'The picture files, or pages of a PDF as file.pdf#2.',
      },
      question: text('What else you want to know about them.'),
    },
    ['question'],
    async (args) => ({ kind: 'image', ...(await imageArgs.validate(args)) })
  ),
  tool(
    'open_program',
    'Open an installed program on the screen for the user, by its name, also with a file in it. The only way to open one: commands and MCP servers have no desktop. You do not see it.',
    {
      name: text('Its full name, such as "Visual Studio Code".'),
      file: text('A file for it to open. Not on Windows.'),
    },
    ['file'],
    async (args) => device({ type: 'open_program', ...(await programArgs.validate(args)) })
  ),
  tool(
    'need_user',
    'Pause and ask the user for something only they can do or know. The last resort: decide yourself whatever a careful colleague would decide.',
    { message: text("What you need and why, in the user's language.") },
    [],
    async (args) => ({ kind: 'need_user', ...(await needUserArgs.validate(args)) })
  ),
  tool(
    'done',
    'End the session. Call it alone, after you saw the results. Someone else compares your summary with what really happened before success is accepted.',
    {
      success: { type: 'boolean', description: 'Whether all of the request was done.' },
      summary: text(
        "For the user, in the user's language: the answer or the result first, where the files are, what was tested and how it went, who did which part when workers did some, and what is missing."
      ),
    },
    [],
    async (args) => ({ kind: 'done', ...(await doneArgs.validate(args)) })
  ),
]

const byName = new Map(WORK_TOOLS.map((entry) => [entry.definition.name, entry]))

export const workToolDefinitions = WORK_TOOLS.map(({ definition }) => definition)

/** The step a call asks for, or why it can't be one. */
export async function readWorkStep(call: {
  name: string
  args: Args
}): Promise<WorkStep | { kind: 'invalid'; error: string }> {
  const found = byName.get(call.name)
  if (!found) {
    return { kind: 'invalid', error: 'unknown_tool' }
  }
  try {
    const step = await found.read(call.args)
    return step.kind === 'device' ? { ...step, note: readNote(call.args.note) } : step
  } catch {
    return {
      kind: 'invalid',
      error: `invalid_arguments: ${call.name} takes ${JSON.stringify(found.definition.parametersSchema.properties)}`,
    }
  }
}

/** What a step is, in one line: for the record, the checks and the approval (WRK-31). */
export function describeWork(action: WorkAction): string {
  switch (action.type) {
    case 'run':
      return action.folder ? `${action.command}\n(${action.folder})` : action.command
    case 'start_worker':
      return `${action.worker}: ${action.task}`
    case 'mcp_tools':
      return action.server
    case 'mcp_call':
      return `${action.server} / ${action.tool} ${JSON.stringify(action.args)}`
    case 'check_process':
    case 'stop_process':
      return action.process
    case 'open_program':
      return action.file ? `${action.name}: ${action.file}` : action.name
    case 'read_skill':
      return action.name
    case 'look_around':
    case 'remember':
      return ''
    default:
      return action.path
  }
}
