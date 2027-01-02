import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePage, router as inertiaRouter } from '@inertiajs/react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import {
  ArrowDown,
  Clock,
  FolderOpen,
  MessageCircle,
  PanelLeft,
  PanelRight,
  Search,
  SquarePen,
  Send,
  Trash2,
} from 'lucide-react'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import LiquidGlassOrb from '~/components/common/liquid_glass_orb'
import type {
  ChatSidebarActivity,
  ChatSidebarDocument,
  ChatSidebarMemory,
  ChatSidebarReminder,
  ChatWelcome,
} from '~/components/chats/sidebar_types'
import ApprovalCard from '~/components/chats/approval/approval_card'
import MessageCard from '~/components/chats/message_card'
import AssistantPanel from '~/components/chats/assistant_panel'
import Attachment from '~/components/chats/attachment'
import ChatBubble from '~/components/chats/chat_bubble'
import ChatPictures from '~/components/chats/chat_pictures'
import LiveBubble from '~/components/chats/live_bubble'
import ChatComposer, {
  type ComposerControls,
  type OutgoingMessage,
} from '~/components/chats/chat_composer'
import Welcome from '~/components/chats/welcome'
import WelcomeDraft from '~/components/chats/welcome_draft'
import MessageSteps from '~/components/chats/message_steps'
import { subscribeLiveEvents } from '~/hooks/use_live_updates'
import { useLiveWork } from '~/hooks/use_live_work'
import { useTurnActivity } from '~/hooks/use_turn_activity'
import { chatLabel } from '~/components/chats/chat_label'
import { ReplyQuote } from '~/components/chats/reply_quote'
import { badgeVariants } from '~/components/ui/badge'
import { Button, buttonVariants } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { urlFor } from '~/client'
import { useTranslation } from '~/hooks/use_translation'
import { chatItems } from '~/lib/chat_feed'
import { formatDate } from '~/lib/format'
import { dropPicture, keepPicture, picturesOf, type SentPicture } from '~/lib/sent_pictures'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

type ChatSummary = Data.Chats.ChatSummary
type ChatConversation = Data.Chats.ChatConversation
type ChatMessage = Data.Chats.ChatMessage

export type ChatHistoryPage = {
  messages: ChatMessage[]
  nextCursor: { createdAt: string; id: string } | null
}

/** How the id of a message that is still on its way starts. */
const SENDING = 'sending-'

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
  assistantDocuments = [],
  welcome,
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
  assistantDocuments?: ChatSidebarDocument[]
  /** How the first conversation begins (P004 ACC-47). */
  welcome?: ChatWelcome
}) {
  const { t, locale } = useTranslation()
  const isAr = locale === 'ar'
  const router = useRouter()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary
  const assistantName = assistantSummary?.name || 'Agento'
  const statusState = assistantSummary?.status.state ?? 'idle'
  const avatarPreset = assistantSummary?.avatarPreset ?? ''

  const [panelOpen, setPanelOpen] = useState(false)
  const [isMeetingAgain, setIsMeetingAgain] = useState(false)
  const composerControls = useRef<ComposerControls>(null)
  const [sideOpen, setSideOpen] = useState(true)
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
        newest.card?.type !== 'approval' &&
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
  const { works, settle } = useLiveWork(openConversationId)
  useEffect(() => {
    return subscribeLiveEvents((event) => {
      if (!('conversationId' in event)) {
        return
      }
      if (openConversationId && event.conversationId === openConversationId) {
        if (event.type === 'conversation.draft') {
          setDraft({ conversationId: event.conversationId, text: event.text })
        } else if (event.type === 'conversation.changed') {
          // Both the open history and this conversation's own sidebar
          // preview refresh (K091-R1).
          inertiaRouter.reload({
            only: ['history', 'chats', 'pendingApprovalsCount'],
            onSuccess: () => {
              setDraft(null)
              settle()
            },
          })
        }
      } else if (event.type === 'conversation.changed') {
        // Another conversation moved: refresh the sidebar list on
        // both chats pages (index and show).
        inertiaRouter.reload({ only: ['chats', 'pendingApprovalsCount'] })
      }
    })
  }, [openConversationId, settle])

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
    | (OutgoingMessage & {
        conversationId: string
        afterId: string | null
        percent: number | null
      })
    | null
  >(null)
  // The form calls back with the functions it had when the sending started.
  const sentPictures = useRef<SentPicture[]>([])
  const newest = messages.at(-1)
  /** Those of it that are in the chat by now. */
  const landed =
    outgoing && outgoing.conversationId === openConversationId
      ? messages
          .slice(messages.findIndex(({ id }) => id === outgoing.afterId) + 1)
          .filter(({ role }) => role === 'user').length
      : 0
  const sending =
    outgoing?.conversationId === openConversationId && landed < Math.max(1, outgoing.files.length)
      ? outgoing
      : null
  const { activity, begin } = useTurnActivity(
    openConversationId,
    newest?.role === 'user' ? newest.createdAt : null
  )
  const showSending = (message: OutgoingMessage) => {
    if (openConversationId) {
      const sent = {
        ...message,
        conversationId: openConversationId,
        afterId: newest?.id ?? null,
        percent: null,
      }
      sentPictures.current = message.files.map(({ name, pictureUrl }) => ({
        conversationId: openConversationId,
        afterId: sent.afterId,
        fileName: name,
        pictureUrl,
      }))
      sentPictures.current.forEach(keepPicture)
      setOutgoing(sent)
      requestAnimationFrame(() => scrollToBottom('smooth'))
    }
  }
  const showUploading = (percent: number | null) =>
    setOutgoing((current) => current && { ...current, percent })
  const pictures = picturesOf(openConversationId, messages)
  const settleSending = (isSent: boolean, unsentFiles: number) => {
    setOutgoing(null)
    if (isSent) {
      begin()
    } else {
      const { length } = sentPictures.current
      sentPictures.current.slice(length - unsentFiles).forEach(dropPicture)
    }
  }
  /** On their way, shown as the messages they become. */
  const leaving: ChatMessage[] = sending
    ? (sending.files.length > 0 ? sending.files : [null])
        .slice(landed)
        .map((file, index, rest) => ({
          id: `${SENDING}${index}`,
          role: 'user',
          content: index === rest.length - 1 ? sending.text || null : null,
          createdAt: null,
          card: null,
          attachment: file && {
            name: file.name,
            isImage: file.pictureUrl !== null,
            pictureId: null,
          },
          work: null,
          replyTo: null,
          reactions: [],
        }))
    : []
  /** They go up one after another: the first of these is the one that moves. */
  const uploadOf = ({ id }: ChatMessage) =>
    id.startsWith(SENDING)
      ? { percent: id === `${SENDING}0` ? (sending?.percent ?? null) : 0 }
      : undefined
  const pictureUrlOf = ({ id, attachment }: ChatMessage): string | null => {
    if (!attachment?.isImage) return null
    if (id.startsWith(SENDING)) {
      return sending?.files[landed + Number(id.slice(SENDING.length))].pictureUrl ?? null
    }
    return (
      pictures.get(id) ??
      (attachment.pictureId ? urlFor('vault.files.preview', { id: attachment.pictureId }) : null)
    )
  }
  const isWriting = draftText !== null && arrivingId === null
  const doing = isWriting
    ? activity === 'searching' || activity === 'coding'
      ? activity
      : 'talking'
    : newest?.role === 'user' && !sending
      ? activity
      : null
  /** One whose message is already here says nothing new. */
  const liveWorks = works.filter(
    ({ work, isOver }) =>
      !(isOver && newest?.role === 'assistant' && newest.work?.source === work.source)
  )
  const turnWork = liveWorks.find(({ work }) => work.source === 'turn')?.work ?? null
  const isOnTurn = statusState !== 'paused' && (doing !== null || turnWork !== null)
  const liveSteps = liveWorks.reduce((count, { work }) => count + work.steps.length, 0)
  useEffect(() => {
    if (isOnTurn || liveSteps > 0) keepInView()
  }, [isOnTurn, liveSteps, keepInView])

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

  const isWelcoming =
    conversation?.kind === 'main' &&
    !sending &&
    (isMeetingAgain || (messages.length === 0 && welcome?.isWaiting === true))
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
                  <span className="flex items-center gap-3">
                    <Link
                      route="spaces.index"
                      className="text-muted-foreground hover:text-foreground text-[11px] font-medium"
                    >
                      {isAr ? 'المساحات' : 'Spaces'}
                    </Link>
                    <Form route="chats.store" method="post" className="flex">
                      {({ processing }) => (
                        <button
                          type="submit"
                          disabled={processing}
                          className="text-brand text-[11px] font-medium hover:underline disabled:opacity-50"
                        >
                          {t('conversations.chats.new')}
                        </button>
                      )}
                    </Form>
                  </span>
                </div>
                {sideChats.length > 0 ? (
                  sideChats.map((chat) => {
                    const active = conversation?.id === chat.id
                    // A chat of a space carries its name; one started alone has none.
                    const Icon = chat.title ? FolderOpen : MessageCircle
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
                        <Icon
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
              aria-label={t('conversations.chats.title')}
              className="glass-thick text-foreground shadow-elevation-1 relative inline-flex h-10 items-center gap-2 rounded-pill px-3 sm:px-4 text-sm font-medium transition-transform hover:scale-[1.02] active:scale-[0.98]"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t('conversations.chats.title')}</span>
              {!panelOpen && chats.length > 0 ? (
                <span aria-hidden="true" className="bg-brand size-2 rounded-pill" />
              ) : null}
            </button>
            <Form route="chats.store" method="post" className="flex">
              {({ processing }) => (
                <button
                  type="submit"
                  disabled={processing}
                  aria-label={t('conversations.chats.new')}
                  title={t('conversations.chats.new')}
                  className="glass-thick text-foreground shadow-elevation-1 inline-flex size-10 items-center justify-center rounded-pill transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                >
                  <SquarePen className="size-4" aria-hidden="true" />
                </button>
              )}
            </Form>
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
          <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col gap-4">
            {nextCursor && !isWelcoming ? (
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

            {isWelcoming ? (
              <Welcome
                name={assistantName}
                avatarPreset={avatarPreset}
                canMeet={welcome?.canMeet ?? false}
                voiceAvailable={voiceAvailable}
                onBack={isMeetingAgain ? () => setIsMeetingAgain(false) : undefined}
                onChosen={(choice) => {
                  setIsMeetingAgain(false)
                  if (choice === 'voice') composerControls.current?.talk()
                  if (choice === 'work') composerControls.current?.focus()
                }}
              />
            ) : !conversation || (messages.length === 0 && !sending) ? (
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
              <ol className="flex flex-col gap-1">
                {chatItems([...messages, ...leaving], (each) => pictureUrlOf(each) !== null).map(
                  (group) => {
                    const message = group[0]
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

                    if (message.card?.type === 'welcome_draft') {
                      return (
                        <li key={message.id}>
                          <WelcomeDraft
                            card={message.card}
                            name={assistantName}
                            avatarPreset={avatarPreset}
                          />
                        </li>
                      )
                    }

                    // The card says it all. The message's own text is for the channels.
                    if (message.card?.type === 'approval' && message.card.status) {
                      return (
                        <li
                          key={message.id}
                          ref={(node) => {
                            if (node) messageRefs.current.set(message.id, node)
                            else messageRefs.current.delete(message.id)
                          }}
                          className="scroll-my-24"
                        >
                          <ApprovalCard
                            card={message.card}
                            onAskAgain={(text) => composerControls.current?.write(text)}
                          />
                        </li>
                      )
                    }

                    const isUser = message.role === 'user'
                    const last = group[group.length - 1]
                    const isPicture = pictureUrlOf(message) !== null
                    const isLeaving = message.id.startsWith(SENDING)
                    const quote = message.replyTo ? (
                      <ReplyQuote
                        role={message.replyTo.role}
                        excerpt={message.replyTo.excerpt}
                        assistantName={assistantName}
                        onJump={
                          message.replyTo.id ? () => jumpToReply(message.replyTo?.id) : undefined
                        }
                      />
                    ) : null
                    const bubble = {
                      isUser,
                      highlighted: group.some(({ id }) => id === highlightedId),
                      header: (
                        <>
                          {quote}
                          {message.attachment && !isPicture ? (
                            <Attachment
                              name={message.attachment.name}
                              isImage={message.attachment.isImage}
                              upload={uploadOf(message)}
                            />
                          ) : null}
                        </>
                      ),
                      footer: last.card ? (
                        <div className="mt-2 max-w-lg text-sm">
                          <MessageCard card={last.card} />
                        </div>
                      ) : undefined,
                    }
                    const hasBubble =
                      last.content || last.card || quote || (message.attachment && !isPicture)
                    return (
                      <li
                        key={message.id}
                        ref={(node) => {
                          for (const { id } of group) {
                            if (node) messageRefs.current.set(id, node)
                            else messageRefs.current.delete(id)
                          }
                        }}
                        className={cn(
                          'group/message flex flex-col gap-1.5 scroll-my-24',
                          isUser ? 'items-end' : 'items-start'
                        )}
                      >
                        {isPicture ? (
                          <ChatPictures
                            pictures={group.map((each) => ({
                              name: each.attachment?.name ?? '',
                              url: pictureUrlOf(each) ?? '',
                              downloadUrl: each.attachment?.pictureId
                                ? urlFor('vault.files.download', { id: each.attachment.pictureId })
                                : null,
                              upload: uploadOf(each),
                            }))}
                            onEdit={
                              canSend
                                ? (picture) => composerControls.current?.draw(picture)
                                : undefined
                            }
                          />
                        ) : null}
                        {message.work ? (
                          <MessageSteps work={message.work} avatarPreset={avatarPreset} />
                        ) : null}
                        {message.id === arrivingId && message.content ? (
                          <LiveBubble
                            {...bubble}
                            text={message.content}
                            typed={typedRef}
                            onGrow={keepInView}
                            onDone={finishTyping}
                          />
                        ) : hasBubble ? (
                          <ChatBubble {...bubble} text={last.content} />
                        ) : null}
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
                        {isLeaving ? (
                          <span
                            role="status"
                            className="text-muted-foreground flex h-4.5 items-center gap-1 px-1 text-[11px]"
                          >
                            <Clock
                              aria-hidden="true"
                              className="size-3 animate-pulse motion-reduce:animate-none"
                            />
                            {t('conversations.chats.sending')}
                          </span>
                        ) : (
                          <time
                            dateTime={last.createdAt ?? undefined}
                            className="text-muted-foreground h-4.5 px-1 text-[11px] opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:opacity-100"
                          >
                            {time}
                          </time>
                        )}
                      </li>
                    )
                  }
                )}
                {isOnTurn ? (
                  <li>
                    <MessageSteps
                      work={turnWork}
                      avatarPreset={avatarPreset}
                      saying={
                        doing && (isWriting || (!turnWork && doing !== 'thinking'))
                          ? t(`common.assistant.expression.${isWriting ? 'talking' : doing}`)
                          : undefined
                      }
                    />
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
                {liveWorks
                  .filter(({ work }) => work.source !== 'turn')
                  .map(({ work }) => (
                    <li key={work.source}>
                      <MessageSteps work={work} avatarPreset={avatarPreset} />
                    </li>
                  ))}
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
            <div ref={composerRef} className="w-full max-w-[760px]">
              <ChatComposer
                conversationId={conversation.id}
                avatarPreset={avatarPreset}
                hasFace={!isWelcoming && assistantSummary !== undefined}
                level={conversation.thinkingLevel}
                status={statusState}
                isWorking={doing !== null}
                voiceAvailable={voiceAvailable}
                lastMessage={newest ?? null}
                onSending={showSending}
                onUploading={showUploading}
                onSettled={settleSending}
                controls={composerControls}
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
        <AssistantPanel
          name={assistantName}
          avatarPreset={assistantSummary ? avatarPreset : null}
          status={statusState}
          draftText={draftText}
          documents={assistantDocuments}
          memory={memorySummary}
          approvalsCount={pendingApprovalsCount}
          reminders={upcomingReminders}
          activity={recentActivity}
          onMeet={
            conversation?.kind === 'main' && welcome?.canMeet && !isWelcoming
              ? () => setIsMeetingAgain(true)
              : undefined
          }
          onClose={() => setSideOpen(false)}
        />
      ) : null}
    </div>
  )
}
