import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePage, router as inertiaRouter } from '@inertiajs/react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import {
  ArrowDown,
  Bell,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Fingerprint,
  FolderOpen,
  KeyRound,
  LogOut,
  Palette,
  PanelLeft,
  PanelRight,
  Pencil,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import AssistantHero from '~/components/assistant/assistant_hero'
import LiquidGlassOrb from '~/components/common/liquid_glass_orb'
import MessageCard from '~/components/chats/message_card'
import ChatBubble from '~/components/chats/chat_bubble'
import LiveBubble from '~/components/chats/live_bubble'
import ChatComposer, { type OutgoingMessage } from '~/components/chats/chat_composer'
import TurnIndicator from '~/components/chats/turn_indicator'
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import { useTurnActivity } from '~/hooks/use_turn_activity'
import { chatLabel } from '~/components/chats/chat_label'
import { ReplyQuote } from '~/components/chats/reply_quote'
import { badgeVariants } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type ChatSummary = Data.Chats.ChatSummary
type ChatConversation = Data.Chats.ChatConversation
type ChatMessage = Data.Chats.ChatMessage

export type ChatHistoryPage = {
  messages: ChatMessage[]
  nextCursor: { createdAt: string; id: string } | null
}

export type ChatSidebarReminder = {
  id: string
  body: string
  nextFireAt: string | null
  recurrence: string | null
}

export type ChatSidebarActivity = {
  id: string
  action: string
  occurredAt: string | null
}

export type ChatSidebarMemory = {
  counts: {
    fact: number
    person: number
    commitment: number
    preference: number
  }
  latest: {
    id: string
    content: string
    type: string
    pending: boolean
    createdAt: string
  } | null
}

const SIDE_TABS = [
  {
    id: 0,
    labelAr: 'المهام المجدولة',
    labelEn: 'Scheduled',
    Icon: CalendarClock,
  },
  {
    id: 1,
    labelAr: 'الموافقات',
    labelEn: 'Approvals',
    Icon: ShieldCheck,
  },
  {
    id: 2,
    labelAr: 'هوية المساعد',
    labelEn: 'Assistant',
    Icon: Fingerprint,
  },
] as const

const ACTIVITY_LABELS: Record<string, { ar: string; en: string }> = {
  'account.registered': { ar: 'تم إنشاء الحساب', en: 'Account created' },
  'account.signed_in': { ar: 'تسجيل دخول جديد', en: 'Signed in' },
  'account.password_reset': { ar: 'تم تغيير كلمة المرور', en: 'Password changed' },
  'account.password_changed': { ar: 'تم تغيير كلمة المرور', en: 'Password changed' },
  'account.appearance_updated': { ar: 'تم تحديث المظهر', en: 'Appearance updated' },
  'account.other_devices_revoked': {
    ar: 'تم تسجيل الخروج من الأجهزة الأخرى',
    en: 'Other devices signed out',
  },
  'account.screen_control_enabled': {
    ar: 'تم تفعيل التحكم في الشاشة',
    en: 'Screen control turned on',
  },
  'account.screen_control_disabled': {
    ar: 'تم إيقاف التحكم في الشاشة',
    en: 'Screen control turned off',
  },
  'screen_control.started': { ar: 'بدأ التحكم في الشاشة', en: 'Screen control started' },
  'screen_control.ended': { ar: 'انتهى التحكم في الشاشة', en: 'Screen control ended' },
  'account.computer_work_enabled': {
    ar: 'تم تفعيل العمل بالملفات والأوامر',
    en: 'Files and commands turned on',
  },
  'account.computer_work_disabled': {
    ar: 'تم إيقاف العمل بالملفات والأوامر',
    en: 'Files and commands turned off',
  },
  'computer_work.started': { ar: 'بدأ العمل على الجهاز', en: 'Work on the computer started' },
  'computer_work.ended': { ar: 'انتهى العمل على الجهاز', en: 'Work on the computer ended' },
  'settings.security_updated': { ar: 'تم تحديث إعدادات الأمان', en: 'Security settings updated' },
  'settings.account_updated': { ar: 'تم تحديث بيانات الحساب', en: 'Account details updated' },
  'settings.assistant_updated': { ar: 'تم تحديث إعدادات المساعد', en: 'Assistant updated' },
}

function formatActivityAction(action: string, isAr: boolean): string {
  const known = ACTIVITY_LABELS[action]
  if (known) return isAr ? known.ar : known.en
  return action.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function activityIcon(action: string) {
  if (action.includes('registered') || action.includes('signed_in')) return UserCheck
  if (action.includes('password')) return KeyRound
  if (action.includes('devices_revoked')) return LogOut
  if (action.includes('security')) return ShieldCheck
  if (action.includes('appearance')) return Palette
  if (action.includes('assistant')) return Sparkles
  if (action.includes('reminder') || action.includes('schedule')) return Send
  return Check
}

function dayBucketLabel(iso: string | null, locale: string, isAr: boolean): string {
  if (!iso) return isAr ? 'أحدث النشاط' : 'Recent activity'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return isAr ? 'أحدث النشاط' : 'Recent activity'
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const itemStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diffDays = Math.round((todayStart - itemStart) / 86_400_000)
  if (diffDays === 0) return isAr ? 'اليوم' : 'Today'
  if (diffDays === 1) return isAr ? 'أمس' : 'Yesterday'
  return formatDate(iso, locale, { day: 'numeric', month: 'short' })
}

function reminderIcon(recurrence: string | null) {
  if (!recurrence || recurrence === 'once') return Bell
  if (recurrence === 'daily') return FileText
  return Clock
}

function formatRecurrence(recurrence: string | null, isAr: boolean): string {
  switch (recurrence) {
    case 'hourly':
      return isAr ? 'كل ساعة' : 'Hourly'
    case 'daily':
      return isAr ? 'يومياً' : 'Daily'
    case 'weekly':
      return isAr ? 'أسبوعياً' : 'Weekly'
    case 'monthly':
      return isAr ? 'شهرياً' : 'Monthly'
    case 'once':
    case null:
    default:
      return isAr ? 'مرة واحدة' : 'Once'
  }
}

export default function ChatsWorkspace({
  chats,
  conversation,
  history,
  canSend = false,
  voiceAvailable = false,
  upcomingReminders = [],
  recentActivity = [],
  pendingApprovalsCount = 0,
  memorySummary,
}: {
  chats: ChatSummary[]
  conversation: ChatConversation | null
  history: ChatHistoryPage | null
  /** PRV-08 (K089): the composer shows only in main/side conversations. */
  canSend?: boolean
  /** A voice conversation can be opened here (P005 ACC-42). */
  voiceAvailable?: boolean
  upcomingReminders?: ChatSidebarReminder[]
  recentActivity?: ChatSidebarActivity[]
  pendingApprovalsCount?: number
  memorySummary?: ChatSidebarMemory
}) {
  const { t, locale } = useTranslation()
  const isAr = locale === 'ar'
  const router = useRouter()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary

  const [panelOpen, setPanelOpen] = useState(false)
  const [sideOpen, setSideOpen] = useState(true)
  const [sideTab, setSideTab] = useState<0 | 1 | 2>(0)
  const [search, setSearch] = useState('')
  const [chatFilter, setChatFilter] = useState<'all' | 'channels' | 'side'>('all')

  const [draft, setDraft] = useState<{ conversationId: string; text: string } | null>(null)
  // The reply that just arrived, while it still appears word after word.
  const [arrivingId, setArrivingId] = useState<string | null>(null)
  const typedRef = useRef('')
  const [messages, setMessages] = useState<ChatMessage[]>(history?.messages ?? [])
  const [nextCursor, setNextCursor] = useState(history?.nextCursor ?? null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  const feedRef = useRef<HTMLDivElement | null>(null)
  const messageRefs = useRef<Map<string, HTMLLIElement>>(new Map())
  const pendingScrollRestoreRef = useRef<number | null>(null)
  const lastScrolledConversationRef = useRef<string | null>(null)
  const pendingJumpRef = useRef<string | null>(null)
  const jumpAttemptsRef = useRef(0)

  const [prevHistory, setPrevHistory] = useState(history)
  const [prevConversationId, setPrevConversationId] = useState(conversation?.id)
  if (history !== prevHistory || conversation?.id !== prevConversationId) {
    const sameConversation =
      conversation?.id !== undefined && conversation?.id === prevConversationId
    setPrevHistory(history)
    setPrevConversationId(conversation?.id)
    const incoming = history?.messages ?? []
    if (sameConversation && messages.length > 0) {
      // A live partial reload returns only the newest page; keep any
      // older pages the user already loaded (K089-R3) by merging on id.
      const newest = incoming.at(-1)
      if (
        newest?.role === 'assistant' &&
        newest.content &&
        !messages.some(({ id }) => id === newest.id)
      ) {
        setArrivingId(newest.id)
      }
      const incomingIds = new Set(incoming.map((m) => m.id))
      const older = messages.filter((m) => !incomingIds.has(m.id))
      setMessages(older.length > 0 ? [...older, ...incoming] : incoming)
      if (older.length === 0) {
        setNextCursor(history?.nextCursor ?? null)
      }
    } else {
      setMessages(incoming)
      setNextCursor(history?.nextCursor ?? null)
      setArrivingId(null)
    }
  }

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = feedRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior })
  }, [])

  // Open every conversation directly at the latest message (WhatsApp style).
  useEffect(() => {
    const id = conversation?.id ?? null
    if (!id || lastScrolledConversationRef.current === id) {
      return
    }
    lastScrolledConversationRef.current = id
    requestAnimationFrame(() => scrollToBottom('auto'))
  }, [conversation?.id, messages.length, scrollToBottom])

  // Preserve viewport position when older messages are prepended above.
  useEffect(() => {
    const prevHeight = pendingScrollRestoreRef.current
    const el = feedRef.current
    if (prevHeight !== null && el) {
      el.scrollTop += el.scrollHeight - prevHeight
      pendingScrollRestoreRef.current = null
    }
  }, [messages])

  // Live updates (K091): the app layout owns the one Transmit
  // subscription; this workspace consumes its events. A draft event
  // grows an assistant bubble through the same ChatBubble as stored
  // messages (web AND telegram conversations alike); a changed event
  // for the open conversation reloads its history (the draft clears
  // when the reload lands), and a changed event for another
  // conversation refreshes the list on the index page. A failed/absent
  // live connection never breaks the page (RT-04).
  const openConversationId = conversation?.id ?? null
  useEffect(() => {
    return subscribeLiveEvents((event) => {
      if (!('conversationId' in event)) {
        return
      }
      if (openConversationId && event.conversationId === openConversationId) {
        if (event.type === 'conversation.draft') {
          setDraft({ conversationId: event.conversationId, text: event.text })
        } else {
          // Both the open history and this conversation's own sidebar
          // preview refresh (K091-R1).
          inertiaRouter.reload({
            only: ['history', 'chats', 'pendingApprovalsCount'],
            onSuccess: () => setDraft(null),
          })
        }
      } else if (event.type === 'conversation.changed') {
        // Another conversation moved: refresh the sidebar list on
        // both chats pages (index and show).
        inertiaRouter.reload({ only: ['chats', 'pendingApprovalsCount'] })
      }
    })
  }, [openConversationId])

  // The draft only ever shows for the conversation it belongs to; a
  // stale draft from a previous conversation is invisible here.
  const draftText =
    draft !== null && draft.conversationId === openConversationId ? draft.text : null

  // Keep the growing reply in view while it streams.
  const keepInView = useCallback(() => {
    if (!showScrollBottom) {
      scrollToBottom('auto')
    }
  }, [showScrollBottom, scrollToBottom])

  const composerRef = useRef<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(0)
  useEffect(() => {
    const composer = composerRef.current
    if (!composer) {
      return
    }
    const observer = new ResizeObserver(() => setComposerHeight(composer.offsetHeight))
    observer.observe(composer)
    return () => observer.disconnect()
  }, [openConversationId, canSend])

  // The feed's own box shrinks once the new padding is in place; scrolling
  // any earlier would stop short of the bottom. The latest `keepInView` is
  // read from a ref so that scrolling near the end never pulls the user down.
  const keepInViewRef = useRef(keepInView)
  useEffect(() => {
    keepInViewRef.current = keepInView
  }, [keepInView])
  useEffect(() => {
    const feed = feedRef.current
    if (!feed) {
      return
    }
    const observer = new ResizeObserver(() => keepInViewRef.current())
    observer.observe(feed)
    return () => observer.disconnect()
  }, [])

  // A message on its way, shown at once. The live reload can bring the stored one first.
  const [outgoing, setOutgoing] = useState<
    (OutgoingMessage & { conversationId: string; afterId: string | null }) | null
  >(null)
  const newest = messages.at(-1)
  const sending =
    outgoing?.conversationId === openConversationId &&
    !messages
      .slice(messages.findIndex(({ id }) => id === outgoing.afterId) + 1)
      .some(({ role }) => role === 'user')
      ? outgoing
      : null
  const { activity, begin } = useTurnActivity(
    openConversationId,
    newest?.role === 'user' ? newest.createdAt : null
  )
  const showSending = (message: OutgoingMessage) => {
    if (openConversationId) {
      setOutgoing({
        ...message,
        conversationId: openConversationId,
        afterId: newest?.id ?? null,
      })
      requestAnimationFrame(() => scrollToBottom('smooth'))
    }
  }
  const settleSending = (isSent: boolean) => {
    setOutgoing(null)
    if (isSent) {
      begin()
    }
  }
  const isWriting = draftText !== null && arrivingId === null
  const doing = isWriting
    ? activity === 'searching' || activity === 'coding'
      ? activity
      : 'talking'
    : newest?.role === 'user' && !sending
      ? activity
      : null
  useEffect(() => {
    if (doing) keepInView()
  }, [doing, keepInView])

  const finishTyping = useCallback(() => {
    typedRef.current = ''
    setArrivingId(null)
  }, [])

  const focusMessage = useCallback((targetId: string) => {
    const node = messageRefs.current.get(targetId)
    if (!node) return false
    node.scrollIntoView({ behavior: 'smooth', block: 'center' })
    window.setTimeout(() => {
      setHighlightedId(targetId)
      window.setTimeout(() => {
        setHighlightedId((current) => (current === targetId ? null : current))
      }, 2000)
    }, 0)
    return true
  }, [])

  const filteredChats = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return chats
    return chats.filter((c) => {
      const label = chatLabel(c, t).toLowerCase()
      const preview = (c.lastMessagePreview ?? '').toLowerCase()
      return label.includes(q) || preview.includes(q)
    })
  }, [chats, search, t])

  const mainChat = filteredChats.find((c) => c.kind === 'main') ?? null
  const channelChats = filteredChats.filter((c) => c.kind === 'channel')
  const sideChats = filteredChats.filter((c) => c.kind === 'side')
  const showChannels = chatFilter === 'all' || chatFilter === 'channels'
  const showSide = chatFilter === 'all' || chatFilter === 'side'

  const loadOlder = useCallback(() => {
    if (!conversation || !nextCursor || loadingOlder) {
      return
    }
    if (feedRef.current) {
      pendingScrollRestoreRef.current = feedRef.current.scrollHeight
    }
    setLoadingOlder(true)
    router.get(
      {
        route: 'chats.show',
        routeParams: { id: conversation.id },
        qs: { beforeCreatedAt: nextCursor.createdAt, beforeId: nextCursor.id },
      },
      undefined,
      {
        only: ['olderHistory'],
        preserveState: true,
        preserveScroll: true,
        onSuccess: (visitedPage) => {
          const older = visitedPage.props.olderHistory as ChatHistoryPage | null
          if (older) {
            setMessages((previous) => {
              const known = new Set(previous.map((m) => m.id))
              const fresh = older.messages.filter((m) => !known.has(m.id))
              return fresh.length > 0 ? [...fresh, ...previous] : previous
            })
            setNextCursor(older.nextCursor)
          }
        },
        onFinish: () => setLoadingOlder(false),
      }
    )
  }, [conversation, nextCursor, loadingOlder, router])

  // If jumping to a message further back in history, complete or keep paging older.
  useEffect(() => {
    const targetId = pendingJumpRef.current
    if (!targetId) return
    if (focusMessage(targetId)) {
      pendingJumpRef.current = null
      jumpAttemptsRef.current = 0
      return
    }
    if (loadingOlder) return
    if (!nextCursor || jumpAttemptsRef.current >= 10) {
      pendingJumpRef.current = null
      jumpAttemptsRef.current = 0
      return
    }
    jumpAttemptsRef.current += 1
    loadOlder()
  }, [messages, loadingOlder, nextCursor, focusMessage, loadOlder])

  const jumpToReply = useCallback(
    (replyId: string | null | undefined) => {
      if (!replyId) return
      if (focusMessage(replyId)) {
        return
      }
      if (nextCursor) {
        jumpAttemptsRef.current = 1
        pendingJumpRef.current = replyId
        loadOlder()
      }
    },
    [focusMessage, nextCursor, loadOlder]
  )

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setShowScrollBottom(distanceFromBottom > 180)
    if (el.scrollTop < 80 && nextCursor && !loadingOlder) {
      loadOlder()
    }
  }, [nextCursor, loadingOlder, loadOlder])

  const assistantName = assistantSummary?.name || 'Agento'
  const statusState = assistantSummary?.status.state ?? 'idle'

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Column 1: Chats drawer flush against the Rail sidebar */}
      {panelOpen ? (
        <aside
          aria-label={t('conversations.chats.title')}
          className="glass-regular hidden h-full w-[288px] shrink-0 flex-col rounded-none border-y-0 border-s-0 border-e md:flex"
        >
          {/* Drawer Header */}
          <div className="flex h-14 shrink-0 items-center justify-between px-4">
            <div className="flex items-center gap-2">
              <h2 className="text-foreground text-sm font-semibold">
                {t('conversations.chats.title')}
              </h2>
              <span className="bg-muted text-muted-foreground rounded-pill px-2 py-0.5 text-[11px] font-medium tabular-nums">
                {chats.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label={isAr ? 'إغلاق القائمة' : 'Close chats'}
              className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-7 items-center justify-center rounded-pill transition-colors"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>
          </div>

          {/* Search input */}
          <div className="px-3 pb-2">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="text-muted-foreground pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'بحث...' : 'Search...'}
                aria-label={isAr ? 'بحث' : 'Search'}
                className="bg-muted/50 h-8 rounded-lg border-0 ps-8 text-xs"
              />
            </div>
          </div>

          {/* Slim underline filter tabs (Linear / Apple style) */}
          <div className="border-border/50 mb-2 flex gap-4 border-b px-4">
            {(
              [
                { id: 'all', ar: 'الكل', en: 'All' },
                { id: 'channels', ar: 'القنوات', en: 'Channels' },
                { id: 'side', ar: 'الجانبية', en: 'Side' },
              ] as const
            ).map((item) => {
              const active = chatFilter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setChatFilter(item.id)}
                  className={cn(
                    'relative pb-2 text-xs font-medium transition-colors',
                    active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {isAr ? item.ar : item.en}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="bg-brand absolute inset-x-0 bottom-0 h-0.5 rounded-pill"
                    />
                  ) : null}
                </button>
              )
            })}
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 pb-4 pt-1">
            {/* Main chat */}
            {chatFilter === 'all' && mainChat ? (
              <Link
                route="chats.show"
                routeParams={{ id: mainChat.id }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors',
                  conversation?.id === mainChat.id
                    ? 'bg-muted text-foreground'
                    : 'text-foreground hover:bg-muted/50'
                )}
              >
                {assistantSummary ? (
                  <AssistantAvatar
                    preset={assistantSummary.avatarPreset}
                    size="sm"
                    label={t('common.assistant.avatar.label')}
                    className="size-7 shrink-0"
                  />
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-medium">
                      {chatLabel(mainChat, t)}
                    </span>
                    {mainChat.lastActivityAt ? (
                      <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                        {formatDate(mainChat.lastActivityAt, locale, { timeStyle: 'short' })}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-muted-foreground truncate text-[11px]">
                    {mainChat.lastMessagePreview ?? t('conversations.chats.noPreview')}
                  </span>
                </div>
              </Link>
            ) : null}

            {/* Channels section (Telegram always visible with crisp brand icon) */}
            {showChannels ? (
              <div className="flex flex-col gap-0.5">
                <p className="text-muted-foreground px-2.5 pb-1 text-[11px] font-medium">
                  {isAr ? 'القنوات' : 'Channels'}
                </p>

                {channelChats.length > 0 ? (
                  channelChats.map((chat) => {
                    const active = conversation?.id === chat.id
                    return (
                      <Link
                        key={chat.id}
                        route="chats.show"
                        routeParams={{ id: chat.id }}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors',
                          active ? 'bg-muted text-foreground' : 'text-foreground hover:bg-muted/50'
                        )}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="text-muted-foreground size-5 shrink-0"
                          aria-hidden="true"
                        >
                          <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                          <path d="M7.5 15 17.8 8.3" />
                        </svg>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-start text-[13px] font-medium">
                              {chatLabel(chat, t)}
                            </span>
                            <span
                              className="bg-success size-1.5 shrink-0 rounded-pill"
                              aria-label={isAr ? 'متصل' : 'Connected'}
                            />
                          </span>
                          <span className="text-muted-foreground truncate text-[11px]">
                            {chat.lastMessagePreview ??
                              (isAr ? 'تيليجرام · متصل' : 'Telegram · Connected')}
                          </span>
                        </div>
                      </Link>
                    )
                  })
                ) : (
                  <Link
                    route="settings.channels.show"
                    className="hover:bg-muted/50 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="text-muted-foreground size-5 shrink-0"
                      aria-hidden="true"
                    >
                      <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                      <path d="M7.5 15 17.8 8.3" />
                    </svg>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-foreground text-[13px] font-medium">
                        {isAr ? 'تيليجرام' : 'Telegram'}
                      </span>
                      <span className="text-muted-foreground truncate text-[11px]">
                        {isAr ? 'غير متصل · اضغط للربط' : 'Not connected · Tap to link'}
                      </span>
                    </div>
                  </Link>
                )}
              </div>
            ) : null}

            {/* Side chats section */}
            {showSide ? (
              <div className="flex flex-1 flex-col gap-0.5">
                <div className="flex items-center justify-between px-2.5 pb-1">
                  <p className="text-muted-foreground text-[11px] font-medium">
                    {isAr ? 'دردشات جانبية' : 'Side chats'}
                  </p>
                  <Link
                    route="spaces.index"
                    className="text-brand text-[11px] font-medium hover:underline"
                  >
                    {isAr ? 'المساحات' : 'Spaces'}
                  </Link>
                </div>
                {sideChats.length > 0 ? (
                  sideChats.map((chat) => {
                    const active = conversation?.id === chat.id
                    return (
                      <Link
                        key={chat.id}
                        route="chats.show"
                        routeParams={{ id: chat.id }}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors',
                          active ? 'bg-muted text-foreground' : 'text-foreground hover:bg-muted/50'
                        )}
                      >
                        <FolderOpen
                          className={cn(
                            'size-4 shrink-0',
                            active ? 'text-brand' : 'text-muted-foreground'
                          )}
                          aria-hidden="true"
                        />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-start text-[13px] font-medium">
                              {chatLabel(chat, t)}
                            </span>
                            {chat.lastActivityAt ? (
                              <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                                {formatDate(chat.lastActivityAt, locale, { timeStyle: 'short' })}
                              </span>
                            ) : null}
                          </span>
                          <span className="text-muted-foreground truncate text-start text-[11px]">
                            {chat.lastMessagePreview ??
                              (isAr ? 'لا توجد رسائل بعد' : 'No messages yet')}
                          </span>
                        </div>
                      </Link>
                    )
                  })
                ) : (
                  <p className="text-muted-foreground px-2.5 py-2 text-xs leading-relaxed">
                    {isAr ? 'لا توجد دردشات جانبية بعد.' : 'No side chats yet.'}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </aside>
      ) : null}

      {/* Column 2: Center Conversation with floating pill header + soft top fade scrim */}
      <main className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {/* Soft top fade scrim behind floating pills */}
        <div
          aria-hidden="true"
          className="from-background/90 via-background/50 pointer-events-none absolute inset-x-0 top-0 z-10 h-24 bg-gradient-to-b to-transparent"
        />

        {/* Floating pill header */}
        <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              aria-expanded={panelOpen}
              className="glass-thick text-foreground shadow-elevation-1 relative inline-flex h-10 items-center gap-2 rounded-pill px-4 text-sm font-medium transition-transform hover:scale-[1.02] active:scale-[0.98]"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
              <span>{t('conversations.chats.title')}</span>
              {!panelOpen && chats.length > 0 ? (
                <span aria-hidden="true" className="bg-brand size-2 rounded-pill" />
              ) : null}
            </button>
          </div>

          {/* Dead-center conversation title regardless of side button widths */}
          <div className="pointer-events-auto absolute inset-x-0 top-1/2 mx-auto flex w-fit max-w-[45%] min-w-0 -translate-y-1/2 items-center justify-center gap-2">
            <h1 dir="auto" className="text-foreground truncate text-sm font-semibold sm:text-base">
              {conversation ? chatLabel(conversation, t) : t('conversations.chats.title')}
            </h1>
            {conversation?.spaces
              .filter((space) => space.name !== chatLabel(conversation, t))
              .map((space) => (
                <Link
                  key={space.id}
                  route="spaces.show"
                  routeParams={{ id: space.id }}
                  className={cn(badgeVariants({ variant: 'brand' }), 'hidden sm:inline-flex')}
                >
                  <FolderOpen className="size-3" aria-hidden="true" />
                  <span dir="auto">{space.name}</span>
                </Link>
              ))}
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            {conversation ? (
              <Form
                route="privacy.forgetConversation"
                routeParams={{ id: conversation.id }}
                method="post"
                options={{ preserveScroll: true }}
              >
                {({ processing }) => (
                  <button
                    type="submit"
                    disabled={processing}
                    className="glass-thick text-muted-foreground hover:text-destructive shadow-elevation-1 inline-flex size-10 items-center justify-center rounded-pill transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                    aria-label={t('conversations.chats.card.forgetConversation')}
                    title={t('conversations.chats.card.forgetConversation')}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                )}
              </Form>
            ) : null}
            {!sideOpen ? (
              <button
                type="button"
                onClick={() => setSideOpen(true)}
                aria-expanded={sideOpen}
                className="glass-thick text-foreground shadow-elevation-1 hidden h-10 items-center gap-2 rounded-pill px-4 text-sm font-medium transition-transform hover:scale-[1.02] active:scale-[0.98] lg:inline-flex"
              >
                <PanelRight className="size-4" aria-hidden="true" />
                <span>{assistantName}</span>
              </button>
            ) : null}
          </div>
        </header>

        {/* Spacious centered message feed */}
        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          className="flex-1 overflow-y-auto px-4 pb-28 pt-20 sm:px-8"
          style={composerHeight ? { paddingBottom: composerHeight + 40 } : undefined}
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4">
            {nextCursor ? (
              <div className="flex justify-center pb-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={loadOlder}
                  disabled={loadingOlder}
                >
                  {t('conversations.chats.loadOlder')}
                </Button>
              </div>
            ) : null}

            {!conversation || (messages.length === 0 && !sending) ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                <LiquidGlassOrb
                  size={290}
                  status={statusState}
                  label={t('common.assistant.avatar.label')}
                />
                <div className="flex flex-col gap-1.5">
                  <p className="text-foreground text-xl font-semibold tracking-tight">
                    {isAr ? `أهلاً، أنا ${assistantName}` : `Hi, I'm ${assistantName}`}
                  </p>
                  <p className="text-muted-foreground max-w-md text-base">
                    {t('conversations.chats.emptyConversation')}
                  </p>
                </div>
                <Link
                  route="settings.channels.show"
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'mt-1')}
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>{isAr ? 'ربط تيليجرام' : 'Connect Telegram'}</span>
                </Link>
              </div>
            ) : (
              <ol className="flex flex-col gap-4">
                {messages.map((message) => {
                  const time = message.createdAt
                    ? formatDate(message.createdAt, locale, { timeStyle: 'short' })
                    : null
                  if (message.role === 'system') {
                    return (
                      <li key={message.id} className="flex flex-col items-center gap-1 py-1">
                        {time ? (
                          <time
                            dateTime={message.createdAt ?? undefined}
                            className="text-muted-foreground text-[11px]"
                          >
                            {time}
                          </time>
                        ) : null}
                        {message.content ? (
                          <p
                            dir="auto"
                            className="text-muted-foreground text-center text-xs whitespace-pre-wrap"
                          >
                            {message.content}
                          </p>
                        ) : null}
                        {message.card ? <MessageCard card={message.card} /> : null}
                      </li>
                    )
                  }

                  const isUser = message.role === 'user'
                  const bubble = {
                    isUser,
                    highlighted: highlightedId === message.id,
                    header: message.replyTo ? (
                      <ReplyQuote
                        role={message.replyTo.role}
                        excerpt={message.replyTo.excerpt}
                        assistantName={assistantName}
                        onJump={
                          message.replyTo.id ? () => jumpToReply(message.replyTo?.id) : undefined
                        }
                      />
                    ) : undefined,
                    footer: message.card ? (
                      <div className="mt-2">
                        <MessageCard card={message.card} />
                      </div>
                    ) : undefined,
                  }
                  return (
                    <li
                      key={message.id}
                      ref={(node) => {
                        if (node) messageRefs.current.set(message.id, node)
                        else messageRefs.current.delete(message.id)
                      }}
                      className={cn(
                        'flex flex-col gap-1 scroll-my-24',
                        isUser ? 'items-end' : 'items-start'
                      )}
                    >
                      {message.id === arrivingId && message.content ? (
                        <LiveBubble
                          {...bubble}
                          text={message.content}
                          typed={typedRef}
                          onGrow={keepInView}
                          onDone={finishTyping}
                        />
                      ) : (
                        <ChatBubble {...bubble} text={message.content} />
                      )}
                      {message.reactions && message.reactions.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1 px-1">
                          {message.reactions.map((reaction, idx) => (
                            <span
                              key={`${reaction.actor}-${reaction.emoji ?? reaction.fallback}-${idx}`}
                              className={cn(
                                'border-border/70 bg-background/80 inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-xs',
                                reaction.actor === 'assistant' && 'border-brand/50'
                              )}
                              aria-label={
                                reaction.actor === 'assistant'
                                  ? t('conversations.chats.reactionByAssistant', {
                                      name: assistantName,
                                    })
                                  : t('conversations.chats.reactionByYou')
                              }
                            >
                              <span>{reaction.emoji ?? reaction.fallback}</span>
                              {reaction.actor === 'assistant' ? (
                                <span
                                  aria-hidden="true"
                                  className="bg-brand size-1.5 rounded-full"
                                />
                              ) : null}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {time ? (
                        <time
                          dateTime={message.createdAt ?? undefined}
                          className="text-muted-foreground px-1 text-[11px]"
                        >
                          {time}
                        </time>
                      ) : null}
                    </li>
                  )
                })}
                {sending ? (
                  <li className="flex flex-col items-end gap-1">
                    <ChatBubble
                      isUser
                      text={sending.text}
                      header={
                        sending.fileName ? (
                          <span className="flex items-center gap-1.5">
                            <FileText aria-hidden="true" className="size-4 shrink-0" />
                            <bdi className="min-w-0 truncate">{sending.fileName}</bdi>
                          </span>
                        ) : undefined
                      }
                    />
                    <span
                      role="status"
                      className="text-muted-foreground inline-flex items-center gap-1 px-1 text-[11px]"
                    >
                      <Clock
                        aria-hidden="true"
                        className="size-3 animate-pulse motion-reduce:animate-none"
                      />
                      {t('conversations.chats.sending')}
                    </span>
                  </li>
                ) : null}
                {isWriting && draftText !== null ? (
                  <li className="flex flex-col items-start gap-1">
                    <LiveBubble
                      isUser={false}
                      text={draftText}
                      typed={typedRef}
                      onGrow={keepInView}
                    />
                  </li>
                ) : null}
                {doing && statusState !== 'paused' ? (
                  <li className="flex flex-col items-start">
                    <TurnIndicator activity={doing} />
                  </li>
                ) : null}
              </ol>
            )}
          </div>
        </div>

        {/* Jump to latest message button (WhatsApp style) */}
        {showScrollBottom ? (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            aria-label={isAr ? 'الانتقال إلى آخر رسالة' : 'Jump to latest message'}
            title={isAr ? 'الانتقال إلى آخر رسالة' : 'Jump to latest message'}
            style={composerHeight ? { bottom: composerHeight + 32 } : undefined}
            className="glass-thick text-foreground shadow-elevation-2 hover:bg-muted/80 absolute bottom-28 end-6 z-10 inline-flex size-10 items-center justify-center rounded-pill transition-transform hover:scale-105 active:scale-95 motion-reduce:transition-none"
          >
            <ArrowDown className="size-4.5" aria-hidden="true" />
          </button>
        ) : null}

        {/* Composer (main/side only, PRV-08) or the floating view-only
            channel pill (rich two-line proportions matching reference) */}
        {canSend && conversation ? (
          <div className="pointer-events-none absolute inset-x-4 bottom-6 flex justify-center sm:inset-x-8">
            <div ref={composerRef} className="w-full max-w-2xl">
              <ChatComposer
                conversationId={conversation.id}
                avatarPreset={assistantSummary?.avatarPreset ?? null}
                status={statusState}
                voiceAvailable={voiceAvailable}
                lastMessage={newest ?? null}
                onSending={showSending}
                onSettled={settleSending}
              />
            </div>
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-x-4 bottom-6 flex justify-center sm:inset-x-8">
            <div className="bg-card/95 border-border/60 shadow-elevation-2 pointer-events-auto flex w-full max-w-2xl items-center justify-between gap-4 rounded-2xl border px-6 py-4 backdrop-blur-xl">
              <div className="flex min-w-0 items-center gap-3.5">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-muted-foreground size-6 shrink-0"
                  aria-hidden="true"
                >
                  <path d="M21.6 4.4 2.9 11.7c-.7.3-.7 1.3 0 1.6l4.6 1.7 1.8 5.5c.2.6.9.8 1.4.4l2.6-2.1 4.6 3.4c.6.4 1.4.1 1.5-.6l3.3-15.6c.2-.9-.5-1.6-1.1-1.6Z" />
                  <path d="M7.5 15 17.8 8.3" />
                </svg>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-foreground text-sm font-semibold">
                    {isAr ? 'عرض فقط' : 'View only'}
                  </span>
                  <span className="text-muted-foreground truncate text-xs sm:text-[13px]">
                    {isAr
                      ? 'تتم مزامنة الرسائل من تيليجرام. يمكنك متابعة هذه المحادثة هنا.'
                      : 'Messages sync from Telegram. You can follow this conversation here.'}
                  </span>
                </div>
              </div>
              <Link
                route="settings.channels.show"
                className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'shrink-0')}
              >
                {isAr ? 'إعدادات القناة' : 'Channel settings'}
              </Link>
            </div>
          </div>
        )}
      </main>

      {/* Column 3: Assistant panel flush on the end edge */}
      {sideOpen ? (
        <aside
          aria-label={assistantName}
          className="glass-regular border-border/70 hidden h-full w-[312px] shrink-0 flex-col rounded-none border-y-0 border-e-0 border-s lg:flex"
        >
          {/* Minimal header */}
          <div className="flex items-center justify-end px-4 pt-3">
            <button
              type="button"
              aria-label={isAr ? 'إغلاق اللوحة' : 'Close panel'}
              onClick={() => setSideOpen(false)}
              className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-8 items-center justify-center rounded-lg transition-colors"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          {/* Identity hero */}
          {assistantSummary ? (
            <AssistantHero
              name={assistantName}
              avatarPreset={assistantSummary.avatarPreset}
              status={statusState}
              approvalWaiting={pendingApprovalsCount > 0}
              draftText={draftText}
              action={
                <Link
                  route="settings.assistant.show"
                  aria-label={isAr ? 'تعديل المساعد' : 'Edit assistant'}
                  title={isAr ? 'تعديل المساعد' : 'Edit assistant'}
                  className="bg-background border-border/70 text-muted-foreground hover:text-foreground shadow-elevation-1 absolute bottom-1.5 end-1.5 flex size-7 items-center justify-center rounded-full border transition-all hover:scale-105"
                >
                  <Pencil className="size-3" aria-hidden="true" />
                </Link>
              }
            />
          ) : null}

          {/* Refined slim segmented tabs */}
          <div className="px-4 pb-4">
            <div className="bg-muted/75 flex gap-1 rounded-xl p-1">
              {SIDE_TABS.map(({ id, labelAr, labelEn, Icon }) => {
                const active = sideTab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSideTab(id)}
                    aria-label={isAr ? labelAr : labelEn}
                    title={isAr ? labelAr : labelEn}
                    className={cn(
                      'relative flex h-8 flex-1 items-center justify-center rounded-lg transition-all',
                      active
                        ? 'bg-background text-foreground shadow-elevation-1'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    {id === 1 && pendingApprovalsCount > 0 ? (
                      <span
                        aria-hidden="true"
                        className="bg-brand absolute top-1.5 end-2.5 size-1.5 rounded-full"
                      />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Scrollable tab content */}
          <div className="border-border/50 flex flex-1 flex-col gap-5 overflow-y-auto border-t px-4 py-4">
            {sideTab === 0 ? (
              <>
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                      {upcomingReminders.length > 0
                        ? isAr
                          ? `${upcomingReminders.length} مهام مجدولة`
                          : `${upcomingReminders.length} scheduled`
                        : isAr
                          ? 'المهام المجدولة'
                          : 'Scheduled tasks'}
                    </h3>
                    <Link
                      route="tasks.index"
                      className="text-brand text-xs font-medium hover:underline"
                    >
                      {isAr ? 'الكل' : 'See all'}
                    </Link>
                  </div>

                  {upcomingReminders.length === 0 ? (
                    <div className="bg-muted/40 border-border/40 flex items-center gap-3 rounded-lg border px-3 py-2.5">
                      <span className="bg-background/80 text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                        <Clock className="size-4" aria-hidden="true" />
                      </span>
                      <p className="text-muted-foreground text-xs leading-snug">
                        {isAr ? 'لا توجد مهام مجدولة حالياً.' : 'Nothing scheduled yet.'}
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {upcomingReminders.map((r) => {
                        const RIcon = reminderIcon(r.recurrence)
                        return (
                          <div
                            key={r.id}
                            className="hover:bg-muted/45 -mx-2 flex items-start gap-3 rounded-md px-2 py-1.5 transition-colors"
                          >
                            <span className="bg-muted/75 text-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                              <RIcon className="size-4" aria-hidden="true" />
                            </span>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <p
                                dir="auto"
                                className="text-foreground truncate text-[13px] leading-snug font-medium"
                              >
                                {r.body}
                              </p>
                              {r.nextFireAt ? (
                                <p className="text-foreground/85 text-xs leading-snug font-semibold tabular-nums">
                                  {formatDate(r.nextFireAt, locale, {
                                    day: 'numeric',
                                    month: 'short',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </p>
                              ) : null}
                              <p className="text-muted-foreground text-[11px]">
                                {formatRecurrence(r.recurrence, isAr)}
                              </p>
                            </div>
                          </div>
                        )
                      })}
                      <Link
                        route="tasks.index"
                        className="text-brand pt-1 text-center text-xs font-medium hover:underline"
                      >
                        {isAr ? 'كل المهام المجدولة' : 'All scheduled tasks'}
                      </Link>
                    </div>
                  )}
                </section>

                <section className="flex flex-col gap-3">
                  {recentActivity.length === 0 ? (
                    <>
                      <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                        {isAr ? 'آخر النشاط' : 'Recent activity'}
                      </h3>
                      <div className="bg-muted/40 border-border/40 flex items-center gap-3 rounded-lg border px-3 py-2.5">
                        <span className="bg-background/80 text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                          <Check className="size-4" aria-hidden="true" />
                        </span>
                        <p className="text-muted-foreground text-xs">
                          {isAr ? 'لا يوجد نشاط حديث بعد.' : 'No activity yet.'}
                        </p>
                      </div>
                    </>
                  ) : (
                    (() => {
                      const sorted = [...recentActivity].sort((a, b) => {
                        const at = a.occurredAt ? Date.parse(a.occurredAt) : 0
                        const bt = b.occurredAt ? Date.parse(b.occurredAt) : 0
                        return bt - at
                      })
                      const groups: { label: string; items: ChatSidebarActivity[] }[] = []
                      for (const act of sorted) {
                        const label = dayBucketLabel(act.occurredAt, locale, isAr)
                        const last = groups[groups.length - 1]
                        if (last && last.label === label) last.items.push(act)
                        else groups.push({ label, items: [act] })
                      }
                      return groups.map((group) => (
                        <div key={group.label} className="flex flex-col gap-2">
                          <h3 className="text-foreground text-[14px] font-semibold tracking-tight">
                            {group.label}
                          </h3>
                          <div className="flex flex-col gap-1">
                            {group.items.map((act) => {
                              const AIcon = activityIcon(act.action)
                              return (
                                <div
                                  key={act.id}
                                  className="hover:bg-muted/45 -mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors"
                                >
                                  <span className="bg-muted/75 text-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                                    <AIcon className="size-4" aria-hidden="true" />
                                  </span>
                                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <p className="text-foreground truncate text-[13px] leading-snug font-medium">
                                      {formatActivityAction(act.action, isAr)}
                                    </p>
                                    {act.occurredAt ? (
                                      <p className="text-muted-foreground text-[11px] tabular-nums">
                                        {formatDate(act.occurredAt, locale, { timeStyle: 'short' })}
                                      </p>
                                    ) : null}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))
                    })()
                  )}
                </section>
              </>
            ) : null}

            {sideTab === 1 ? (
              <section className="bg-muted/40 border-border/40 flex flex-col gap-3 rounded-xl border p-3.5">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck
                    className={cn(
                      'mt-0.5 size-4 shrink-0',
                      pendingApprovalsCount > 0 ? 'text-brand' : 'text-muted-foreground/70'
                    )}
                    aria-hidden="true"
                  />
                  <p className="text-foreground text-[13px] leading-snug font-medium">
                    {pendingApprovalsCount > 0
                      ? isAr
                        ? `${pendingApprovalsCount} قرارات بانتظار موافقتك`
                        : `${pendingApprovalsCount} waiting for approval`
                      : isAr
                        ? 'لا توجد موافقات معلّقة.'
                        : 'All caught up — nothing pending.'}
                  </p>
                </div>
                <Link
                  route="tasks.index"
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-full')}
                >
                  {isAr ? 'عرض في المهام' : 'Review in Tasks'}
                </Link>
              </section>
            ) : null}

            {sideTab === 2 ? (
              <div className="flex flex-col gap-6">
                {/* How the assistant works with you */}
                <section className="flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-foreground text-[15px] font-semibold">
                      {isAr
                        ? `كيف يعمل ${assistantName} معك`
                        : `How ${assistantName} works with you`}
                    </h3>
                    <Link
                      route="settings.assistant.show"
                      className="text-brand shrink-0 text-[13px] font-medium underline underline-offset-4 hover:opacity-80"
                    >
                      {isAr ? 'تعديل' : 'Edit'}
                    </Link>
                  </div>

                  <div className="flex flex-col gap-3.5">
                    {(
                      [
                        {
                          start: isAr ? 'ودود' : 'Warm',
                          end: isAr ? 'رسمي' : 'Formal',
                          level: 4,
                        },
                        {
                          start: isAr ? 'مفصّل' : 'Detailed',
                          end: isAr ? 'مختصر' : 'Brief',
                          level: 2,
                        },
                        {
                          start: isAr ? 'يتصرف مباشرة' : 'Acts directly',
                          end: isAr ? 'يسأل قبل التصرف' : 'Asks first',
                          level: 2,
                        },
                      ] as const
                    ).map((trait) => (
                      <div key={trait.start} className="flex flex-col gap-2">
                        <div className="text-muted-foreground flex items-center justify-between text-xs">
                          <span>{trait.start}</span>
                          <span>{trait.end}</span>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
                          {[0, 1, 2, 3, 4].map((idx) => (
                            <span
                              key={idx}
                              className={cn(
                                'h-[5px] rounded-full',
                                idx < trait.level ? 'bg-brand' : 'bg-muted'
                              )}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* What it remembers about you */}
                <section className="flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-foreground text-[15px] font-semibold">
                      {isAr ? 'ما يتذكّره عنك' : 'What it remembers'}
                    </h3>
                    <Link
                      route="memory.index"
                      className="text-brand shrink-0 text-[13px] font-medium underline underline-offset-4 hover:opacity-80"
                    >
                      {isAr ? 'الذاكرة' : 'Memory'}
                    </Link>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        {
                          count: memorySummary?.counts.fact ?? 0,
                          label: isAr ? 'عنك' : 'About you',
                        },
                        {
                          count: memorySummary?.counts.person ?? 0,
                          label: isAr ? 'الأشخاص' : 'People',
                        },
                        {
                          count: memorySummary?.counts.commitment ?? 0,
                          label: isAr ? 'الأحداث' : 'Events',
                        },
                        {
                          count: memorySummary?.counts.preference ?? 0,
                          label: isAr ? 'الأسلوب' : 'Style',
                        },
                      ] as const
                    ).map((chip) => (
                      <Link
                        key={chip.label}
                        route="memory.index"
                        className="border-border/90 hover:bg-muted/50 inline-flex items-center gap-1.5 rounded-pill border border-dashed px-3 py-1.5 text-xs transition-colors"
                      >
                        <span className="text-brand font-semibold tabular-nums">{chip.count}</span>
                        <span className="text-foreground">{chip.label}</span>
                      </Link>
                    ))}
                  </div>
                </section>

                {/* Latest learned memory card */}
                {memorySummary?.latest ? (
                  <section className="bg-muted/65 flex flex-col gap-3 rounded-2xl p-4">
                    <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
                      <span className="bg-brand size-2 rounded-full" aria-hidden="true" />
                      <span>
                        {memorySummary.latest.pending
                          ? isAr
                            ? 'بانتظار تأكيدك'
                            : 'Waiting to confirm'
                          : isAr
                            ? 'تعلّمه حديثاً'
                            : 'Recently learned'}
                      </span>
                    </div>
                    <p
                      dir="auto"
                      className="text-foreground text-[13.5px] leading-relaxed font-medium"
                    >
                      “{memorySummary.latest.content}”
                    </p>
                    <div className="flex items-center gap-2 pt-0.5">
                      {memorySummary.latest.pending ? (
                        <>
                          <Form
                            route="memory.confirmPending"
                            routeParams={{ id: memorySummary.latest.id }}
                            method="patch"
                            options={{ preserveScroll: true }}
                          >
                            {({ processing }) => (
                              <button
                                type="submit"
                                disabled={processing}
                                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                              >
                                {isAr ? 'صحيح' : 'Confirm'}
                              </button>
                            )}
                          </Form>
                          <Form
                            route="memory.dismissPending"
                            routeParams={{ id: memorySummary.latest.id }}
                            method="delete"
                            options={{ preserveScroll: true }}
                          >
                            {({ processing }) => (
                              <button
                                type="submit"
                                disabled={processing}
                                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                              >
                                {isAr ? 'انسَ هذا' : 'Forget this'}
                              </button>
                            )}
                          </Form>
                        </>
                      ) : (
                        <>
                          <Link
                            route="memory.index"
                            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                          >
                            {isAr ? 'صحيح' : 'Looks right'}
                          </Link>
                          <Form
                            route="memory.destroy"
                            routeParams={{ id: memorySummary.latest.id }}
                            method="delete"
                            options={{ preserveScroll: true }}
                          >
                            {({ processing }) => (
                              <button
                                type="submit"
                                disabled={processing}
                                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                              >
                                {isAr ? 'انسَ هذا' : 'Forget this'}
                              </button>
                            )}
                          </Form>
                        </>
                      )}
                    </div>
                  </section>
                ) : (
                  <section className="bg-muted/50 flex flex-col gap-2.5 rounded-2xl p-4">
                    <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
                      <span className="bg-brand/60 size-2 rounded-full" aria-hidden="true" />
                      <span>{isAr ? 'الذاكرة' : 'Memory'}</span>
                    </div>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {isAr
                        ? 'عندما تتحدث مع المساعد سيحفظ ما يهمك هنا ويمكنك تعديله أو نسيانه في أي وقت.'
                        : 'As you chat, your assistant saves helpful facts here — edit or forget them anytime.'}
                    </p>
                  </section>
                )}
              </div>
            ) : null}
          </div>
        </aside>
      ) : null}
    </div>
  )
}
