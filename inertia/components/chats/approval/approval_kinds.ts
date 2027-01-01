import {
  CalendarDays,
  CreditCard,
  FileText,
  Mail,
  Megaphone,
  MessageCircle,
  Monitor,
  ShieldCheck,
  Trash2,
  UserPlus,
  type LucideIcon,
} from 'lucide-react'
import type { Data } from '@generated/data'

export type ApprovalCardData = NonNullable<Data.Chats.ChatMessage['card']>
export type ApprovalDetail = NonNullable<ApprovalCardData['details']>[number]

export type ApprovalShape =
  'email' | 'event' | 'item' | 'share' | 'post' | 'comment' | 'device' | 'message' | 'pay' | 'other'

export interface ApprovalKind {
  shape: ApprovalShape
  icon: LucideIcon
  /** The name of the service, as it writes it itself. */
  service?: string
  /** Red for what removes, black for money. */
  tone?: 'destructive' | 'strong'
  /** The service can take it back: its text says how. */
  undoable?: boolean
}

const KINDS: Record<string, ApprovalKind> = {
  gmail_send: { shape: 'email', icon: Mail, service: 'Gmail' },
  send_email: { shape: 'email', icon: Mail },
  gmail_delete: {
    shape: 'item',
    icon: Trash2,
    service: 'Gmail',
    tone: 'destructive',
    undoable: true,
  },
  calendar_create_event: {
    shape: 'event',
    icon: CalendarDays,
    service: 'Google Calendar',
    undoable: true,
  },
  calendar_update_event: {
    shape: 'event',
    icon: CalendarDays,
    service: 'Google Calendar',
    undoable: true,
  },
  calendar_delete_event: {
    shape: 'event',
    icon: Trash2,
    service: 'Google Calendar',
    tone: 'destructive',
    undoable: true,
  },
  drive_update_file: { shape: 'item', icon: FileText, service: 'Google Drive' },
  drive_share_file: { shape: 'share', icon: UserPlus, service: 'Google Drive', undoable: true },
  drive_delete_file: {
    shape: 'item',
    icon: Trash2,
    service: 'Google Drive',
    tone: 'destructive',
    undoable: true,
  },
  notion_archive_page: {
    shape: 'item',
    icon: Trash2,
    service: 'Notion',
    tone: 'destructive',
    undoable: true,
  },
  facebook_publish_post: { shape: 'post', icon: Megaphone, service: 'Facebook' },
  facebook_schedule_post: {
    shape: 'post',
    icon: Megaphone,
    service: 'Facebook',
    undoable: true,
  },
  facebook_delete_post: {
    shape: 'post',
    icon: Trash2,
    service: 'Facebook',
    tone: 'destructive',
  },
  facebook_reply_comment: { shape: 'comment', icon: MessageCircle, service: 'Facebook' },
  control_computer: { shape: 'device', icon: Monitor },
  work_on_computer: { shape: 'device', icon: Monitor },
  screen_control_step: { shape: 'device', icon: Monitor },
  scheduled_message: { shape: 'message', icon: MessageCircle, undoable: true },
  payment: { shape: 'pay', icon: CreditCard, tone: 'strong' },
}

const OTHER: ApprovalKind = { shape: 'other', icon: ShieldCheck }

/** `name` finds the texts of the kind. An action nobody drew shows every field it has. */
export function approvalKind(actionType: string | null): ApprovalKind & { name: string } {
  const kind = actionType && Object.hasOwn(KINDS, actionType) ? KINDS[actionType] : null
  return kind ? { ...kind, name: actionType! } : { ...OTHER, name: 'other' }
}
