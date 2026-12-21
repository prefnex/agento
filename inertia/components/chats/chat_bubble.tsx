import type { ReactNode } from 'react'
import MessageMarkdown from '~/components/chats/message_markdown'
import { cn } from '~/lib/utils'

/**
 * The one message-bubble shell (K089, UI-02): stored messages and the
 * live-streamed draft render through this same component so the two can
 * never drift apart visually. Assistant text goes through
 * MessageMarkdown (K088); user text stays plain with `dir="auto"`.
 * Cards, reply quotes and reaction chips are composed by the workspace
 * through the `header`/`footer` slots.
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
        'max-w-[82%] rounded-xl px-4 py-2.5 text-sm leading-relaxed transition-shadow duration-300 motion-reduce:transition-none sm:max-w-[74%]',
        isUser
          ? 'bg-brand/15 text-foreground rounded-ee-[6px]'
          : 'bg-muted text-foreground rounded-es-[6px]',
        highlighted && 'ring-brand/60 ring-2'
      )}
    >
      {header ?? null}
      {text ? (
        isUser ? (
          <p dir="auto" className="break-words whitespace-pre-wrap">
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
