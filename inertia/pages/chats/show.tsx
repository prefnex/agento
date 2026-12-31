import { Head } from '@inertiajs/react'
import AppFullBleedLayout from '~/layouts/app_full_bleed'
import ChatsWorkspace, {
  type ChatHistoryPage,
  type ChatSidebarActivity,
  type ChatSidebarReminder,
} from '~/components/chats/chats_workspace'
import type {
  ChatSidebarDocument,
  ChatSidebarMemory,
  ChatWelcome,
} from '~/components/chats/sidebar_types'
import { chatLabel } from '~/components/chats/chat_label'
import { useTranslation } from '~/hooks/use_translation'
import type { Data } from '@generated/data'
import type { InertiaProps } from '~/types'

type PageProps = InertiaProps<{
  chats?: Data.Chats.ChatSummary[]
  conversation: Data.Chats.ChatConversation
  canSend?: boolean
  voiceAvailable?: boolean
  history: ChatHistoryPage
  olderHistory: ChatHistoryPage | null
  upcomingReminders?: ChatSidebarReminder[]
  recentActivity?: ChatSidebarActivity[]
  pendingApprovalsCount?: number
  memorySummary?: ChatSidebarMemory
  assistantDocuments?: ChatSidebarDocument[]
  welcome?: ChatWelcome
}>

export default function ChatsShow({
  chats = [],
  conversation,
  canSend = false,
  voiceAvailable = false,
  history,
  upcomingReminders = [],
  recentActivity = [],
  pendingApprovalsCount = 0,
  memorySummary,
  assistantDocuments,
  welcome,
}: PageProps) {
  const { t } = useTranslation()

  return (
    <>
      <Head title={chatLabel(conversation, t)} />
      <ChatsWorkspace
        chats={chats}
        conversation={conversation}
        canSend={canSend}
        voiceAvailable={voiceAvailable}
        history={history}
        upcomingReminders={upcomingReminders}
        recentActivity={recentActivity}
        pendingApprovalsCount={pendingApprovalsCount}
        memorySummary={memorySummary}
        assistantDocuments={assistantDocuments}
        welcome={welcome}
      />
    </>
  )
}

ChatsShow.layout = [AppFullBleedLayout]
