import {
  AppWindow,
  Bell,
  Blocks,
  Brain,
  CalendarDays,
  Eye,
  FileText,
  Flag,
  FolderOpen,
  HardDrive,
  Hourglass,
  Keyboard,
  Lightbulb,
  ListChecks,
  Mail,
  MousePointerClick,
  Move,
  MoveVertical,
  Newspaper,
  NotebookText,
  PencilLine,
  Plug,
  Radar,
  Search,
  Send,
  Square,
  Terminal,
  Type,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { AssistantMood } from '~/components/assistant/assistant_avatar'
import type { Data } from '@generated/data'

export type MessageWork = NonNullable<Data.Chats.ChatMessage['work']>
export type WorkStep = MessageWork['steps'][number]

/** By how the name of a tool starts or reads, the closest first. */
const TOOL_ICONS: readonly (readonly [RegExp, LucideIcon])[] = [
  [/^calendar_/, CalendarDays],
  [/^gmail_/, Mail],
  [/^drive_/, HardDrive],
  [/^notion_/, NotebookText],
  [/^facebook_/, Newspaper],
  [/reminder|recurrence/, Bell],
  [/scheduled_message/, Send],
  [/goal/, Flag],
  [/monitor/, Radar],
  [/vault/, FileText],
  [/space/, FolderOpen],
  [/connection/, Plug],
  [/task/, ListChecks],
  [/memory|remember|forget/, Brain],
  [/search|find|web/, Search],
  [/screen|computer/, AppWindow],
]

const DEVICE_ICONS: Record<string, LucideIcon> = {
  zoom: Eye,
  move: Move,
  click: MousePointerClick,
  drag: Move,
  scroll: MoveVertical,
  type: Type,
  press: Keyboard,
  wait: Hourglass,
  open_app: AppWindow,
  open_program: AppWindow,
  look_around: Eye,
  list_files: FolderOpen,
  search_files: Search,
  read_file: FileText,
  write_file: PencilLine,
  edit_file: PencilLine,
  run: Terminal,
  check_process: Terminal,
  stop_process: Square,
  start_worker: Blocks,
  read_skill: FileText,
  mcp_tools: Blocks,
  mcp_call: Blocks,
  remember: Brain,
  look_at_image: Eye,
}

const READS = /_(?:list|read|search|query|insights)|^(?:list|find|read|look|zoom|search|check)/

export function stepIcon({ kind, name }: WorkStep): LucideIcon {
  if (kind === 'thinking') return Lightbulb
  if (kind === 'device') return DEVICE_ICONS[name ?? ''] ?? MousePointerClick
  return TOOL_ICONS.find(([pattern]) => pattern.test(name ?? ''))?.[1] ?? Wrench
}

/** The face beside a step while it runs. */
export function stepMood(step: WorkStep | undefined): AssistantMood {
  if (!step || step.kind === 'thinking') return 'think'
  return READS.test(step.name ?? '') ? 'read' : 'act'
}

/** What all of it was, for the line it folds into. */
export function workKind({
  source,
  steps,
}: MessageWork): 'thought' | 'searched' | 'worked' | 'onDevice' {
  if (source !== 'turn') return 'onDevice'
  const tools = steps.filter(({ kind }) => kind !== 'thinking')
  if (tools.length === 0) return 'thought'
  return tools.every(({ name }) => READS.test(name ?? '')) ? 'searched' : 'worked'
}
