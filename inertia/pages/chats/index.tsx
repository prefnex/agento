import { Head, usePage } from '@inertiajs/react'
import { Link } from '@adonisjs/inertia/react'
import { MessagesSquare } from 'lucide-react'
import AppLayout from '~/layouts/app'
import PageHeader from '~/components/common/page_header'
import { GroupedList } from '~/components/common/grouped_list'
import AssistantAvatar from '~/components/assistant/assistant_avatar'
import { Card } from '~/components/ui/card'
import { chatLabel } from '~/components/chats/chat_label'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate } from '~/lib/format'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type PageProps = InertiaProps<{ chats: Data.Chats.ChatSummary[] }>

/**
 * Chats list (K042): main first, then channel chats (identity display
 * name, or the raw channel name once unlinked), then side chats —
 * each with its last-message preview and locale-formatted time.
 * View-only: rows link to the history, there is no composer here.
 */
export default function ChatsIndex({ chats }: PageProps) {
  const { t, locale } = useTranslation()
  const page = usePage()
  const assistantSummary = page.props.assistantSummary

  return (
    <>
      <Head title={t('conversations.chats.title')} />
      <PageHeader title={t('conversations.chats.title')} />

      {chats.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">{t('conversations.chats.emptyList')}</p>
        </Card>
      ) : (
        <GroupedList>
          {chats.map((chat) => {
            const showAvatar = chat.kind === 'main' || chat.kind === 'channel'
            return (
              <Link
                key={chat.id}
                route="chats.show"
                routeParams={{ id: chat.id }}
                className="flex min-h-14 items-center gap-4 px-4 py-3 transition-colors hover:bg-accent/50"
              >
                {showAvatar && assistantSummary ? (
                  <AssistantAvatar
                    preset={assistantSummary.avatarPreset}
                    size="sm"
                    label={t('common.assistant.avatar.label')}
                    className="shrink-0"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                  >
                    <MessagesSquare className="size-4" />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span dir="auto" className="truncate font-medium">
                    {chatLabel(chat, t)}
                  </span>
                  <span
                    dir="auto"
                    className={cn(
                      'truncate text-sm',
                      chat.lastMessagePreview ? '' : 'text-muted-foreground'
                    )}
                  >
                    {chat.lastMessagePreview ?? t('conversations.chats.noPreview')}
                  </span>
                </span>
                {chat.lastActivityAt ? (
                  <time
                    dateTime={chat.lastActivityAt}
                    className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                  >
                    {formatDate(chat.lastActivityAt, locale, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </time>
                ) : null}
              </Link>
            )
          })}
        </GroupedList>
      )}
    </>
  )
}

ChatsIndex.layout = [AppLayout]
