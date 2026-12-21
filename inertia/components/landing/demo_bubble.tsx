import { cn } from '~/lib/utils'

/**
 * A drawn message in the landing examples. Same shape and colors as
 * `chats/chat_bubble`, without its Markdown rendering: the text here is a
 * fixed translated line, not a stored message.
 */
export default function DemoBubble({
  from,
  children,
  className,
}: {
  from: 'user' | 'assistant'
  children: string
  className?: string
}) {
  return (
    <p
      className={cn(
        'w-fit max-w-[92%] rounded-xl px-4 py-2.5 text-pretty text-foreground',
        from === 'user'
          ? 'self-end rounded-ee-xs bg-brand/15'
          : 'self-start rounded-es-xs bg-muted',
        className
      )}
    >
      {children}
    </p>
  )
}
