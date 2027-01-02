import type { ReactNode } from 'react'
import MessageMarkdown from '~/components/chats/message_markdown'
import { cn } from '~/lib/utils'

/**
 * The one message shell (K089, UI-02): stored messages and the live-streamed draft
 * render through it, so the two can never drift apart. The user's words sit in a soft
 * bubble, and the assistant's are plain text on the page, through MessageMarkdown (K088).
 * Cards and reply quotes are composed by the workspace through `header` and `footer`.
 */
export default function ChatBubble({
  isUser,
  text,
  highlighted = false,
  header,
  footer,
}: {
  isUser: boolean
  text: string | null
  highlighted?: boolean
  header?: ReactNode
  footer?: ReactNode
}) {
  return (
    <div
      className={cn(
        'text-foreground text-base leading-[1.75] [overflow-wrap:anywhere] transition-shadow duration-300 motion-reduce:transition-none',
        isUser ? 'bg-muted max-w-[min(35rem,82%)] rounded-[22px] px-4.5 py-2' : 'w-full rounded-lg',
        highlighted && 'ring-brand/60 ring-2'
      )}
    >
      {header ?? null}
      {text ? (
        isUser ? (
          <p dir="auto" className="whitespace-pre-wrap">
            {text}
          </p>
        ) : (
          <MessageMarkdown text={text} />
        )
      ) : null}
      {footer ?? null}
    </div>
  )
}
