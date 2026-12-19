import { useState } from 'react'
import { Head, usePage } from '@inertiajs/react'
import { Form, Link, useRouter } from '@adonisjs/inertia/react'
import { ArrowLeft, FolderOpen, Trash2 } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { badgeVariants } from '~/components/ui/badge'
import { Card } from '~/components/ui/card'
import MessageCard from '~/components/chats/message_card'
import { chatLabel } from '~/components/chats/chat_label'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type ChatMessage = Data.Chats.ChatMessage
type HistoryPage = { messages: ChatMessage[]; nextCursor: { createdAt: string; id: string } | null }

type PageProps = InertiaProps<{
  conversation: Data.Chats.ChatConversation
  history: HistoryPage
  olderHistory: HistoryPage | null
}>

/**
 * Conversation history (K042): oldest→newest bubbles, live-resolved
 * cards, load-older via an Inertia partial reload merged client-side
 * with the scroll position preserved. View-only on every kind — no
 * composer is rendered anywhere on this page.
 */
export default function ChatsShow({ conversation, history }: PageProps) {
  const { t, locale } = useTranslation()
  const router = useRouter()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary
  const [messages, setMessages] = useState<ChatMessage[]>(history.messages)
  const [nextCursor, setNextCursor] = useState(history.nextCursor)
  const [loadingOlder, setLoadingOlder] = useState(false)

  // Load the next older page with a partial reload, merge it above
  // the current history in the success callback, then restore the
  // scroll offset the prepend shifted (double rAF: after the commit).
  const loadOlder = () => {
    if (!nextCursor || loadingOlder) {
      return
    }
    const snapshot = {
      height: document.documentElement.scrollHeight,
      y: window.scrollY,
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
          // The visit callback types props loosely (shared props only);
          // our own server guarantees the olderHistory page shape here.
          const olderHistoryProp: unknown = visitedPage.props.olderHistory
          const older = olderHistoryProp as HistoryPage | null
          if (older) {
            setMessages((previous) => {
              const known = new Set(previous.map((message) => message.id))
              const fresh = older.messages.filter((message) => !known.has(message.id))
              return fresh.length > 0 ? [...fresh, ...previous] : previous
            })
            setNextCursor(older.nextCursor)
          }
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const delta = document.documentElement.scrollHeight - snapshot.height
              window.scrollTo(0, snapshot.y + delta)
            })
          })
        },
        onFinish: () => setLoadingOlder(false),
      }
    )
  }

  return (
    <>
      <Head title={chatLabel(conversation, t)} />

      <div className="flex flex-col gap-2">
        <Link
          route="chats.index"
          className="inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          {t('conversations.chats.back')}
        </Link>
        <PageHeader title={chatLabel(conversation, t)} />
        {conversation.spaces.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {conversation.spaces.map((space) => (
              <Link
                key={space.id}
                route="spaces.show"
                routeParams={{ id: space.id }}
                className={badgeVariants({ variant: 'brand' })}
              >
                <FolderOpen aria-hidden="true" />
                <span dir="auto">{space.name}</span>
              </Link>
            ))}
          </div>
        ) : null}
        <Form
          route="privacy.forgetConversation"
          routeParams={{ id: conversation.id }}
          method="post"
          options={{ preserveScroll: true }}
        >
          {({ processing }) => (
            <Button
              type="submit"
              variant="ghost"
              size="sm"
              disabled={processing}
              className="self-start text-destructive"
            >
              <Trash2 aria-hidden="true" className="size-4" />
              {t('conversations.chats.card.forgetConversation')}
            </Button>
          )}
        </Form>
      </div>

      {conversation.kind === 'channel' ? (
        <Alert variant="info">
          <AlertDescription>{t('conversations.chats.readOnlyNotice')}</AlertDescription>
        </Alert>
      ) : null}

      {nextCursor ? (
        <div className="flex justify-center">
          <Button type="button" variant="secondary" onClick={loadOlder} disabled={loadingOlder}>
            {t('conversations.chats.loadOlder')}
          </Button>
        </div>
      ) : null}

      {messages.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">
            {t('conversations.chats.emptyConversation')}
          </p>
        </Card>
      ) : (
        <ol className="flex flex-col gap-4">
          {messages.map((message) => {
            const time = message.createdAt
              ? formatDate(message.createdAt, locale, { timeStyle: 'short' })
              : null
            if (message.role === 'system') {
              return (
                <li key={message.id} className="flex flex-col items-center gap-1">
                  {message.content ? (
                    <p
                      dir="auto"
                      className="text-center text-sm whitespace-pre-wrap text-muted-foreground"
                    >
                      {message.content}
                    </p>
                  ) : null}
                  {message.card ? <MessageCard card={message.card} /> : null}
                  {time ? (
                    <time
                      dateTime={message.createdAt ?? undefined}
                      className="text-xs text-muted-foreground"
                    >
                      {time}
                    </time>
                  ) : null}
                </li>
              )
            }

            const isUser = message.role === 'user'
            return (
              <li
                key={message.id}
                className={cn(
                  'flex flex-col gap-1',
                  isUser ? 'ms-auto items-end' : 'me-auto items-start'
                )}
              >
                <div
                  className={cn('flex max-w-[85%] items-start gap-2', isUser && 'flex-row-reverse')}
                >
                  {!isUser && assistantSummary ? (
                    <AssistantAvatar
                      preset={assistantSummary.avatarPreset}
                      size="sm"
                      label={t('common.assistant.avatar.label')}
                      className="mt-0.5 shrink-0"
                    />
                  ) : null}
                  <div
                    className={cn(
                      'min-w-0 rounded-2xl px-4 py-3',
                      isUser
                        ? 'bg-primary text-primary-foreground'
                        : 'glass-card text-card-foreground'
                    )}
                  >
                    {message.content ? (
                      <p dir="auto" className="text-start break-words whitespace-pre-wrap">
                        {message.content}
                      </p>
                    ) : null}
                    {message.card ? <MessageCard card={message.card} /> : null}
                  </div>
                </div>
                {time ? (
                  <time
                    dateTime={message.createdAt ?? undefined}
                    className="text-xs text-muted-foreground"
                  >
                    {time}
                  </time>
                ) : null}
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}

ChatsShow.layout = [AppLayout]
