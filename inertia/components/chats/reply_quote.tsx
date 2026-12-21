import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/**
 * The quoted message above a reply bubble (K083, OVR-51): who wrote the
 * replied-to message and an excerpt. When the replied message is one of
 * ours it is a button that jumps to it; a quote-only reply (the original
 * was never stored) is plain text.
 */
export function ReplyQuote({
  role,
  excerpt,
  assistantName,
  onJump,
}: {
  role: string
  excerpt: string
  assistantName: string
  onJump?: () => void
}) {
  const { t } = useTranslation()
  const label =
    role === 'assistant'
      ? assistantName
      : role === 'user'
        ? t('conversations.chats.replyYou')
        : t('conversations.chats.replyUnknown')

  const body = (
    <>
      <p className="text-muted-foreground font-medium">{label}</p>
      <p dir="auto" className="text-foreground/80 line-clamp-2">
        {excerpt}
      </p>
    </>
  )
  const base =
    'border-brand/60 bg-background/40 mb-2 block w-full rounded-lg border-s-2 px-2.5 py-1.5 text-start text-xs'

  if (onJump) {
    return (
      <button
        type="button"
        onClick={onJump}
        className={cn(base, 'hover:bg-background/70 cursor-pointer transition-colors')}
      >
        {body}
      </button>
    )
  }
  return <div className={base}>{body}</div>
}
