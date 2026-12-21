import { useRef, useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import { Send } from 'lucide-react'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import { cn } from '~/lib/utils'

/**
 * The web-chat composer (K089, screens.md §3.4): a glass panel with an
 * auto-growing text box and a send button, in the user's main and side
 * conversations only (PRV-08). Enter sends, Shift+Enter is a new line.
 * The "+" file button is K090; the microphone waits for the voice
 * decision (T302). Submission is a plain Inertia POST behind the same
 * validation and rate limits as every other dashboard write (RT-01);
 * the reply streams back over Transmit.
 */
export default function ChatComposer({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  return (
    <Form
      route="chats.messages.store"
      routeParams={{ id: conversationId }}
      method="post"
      options={{ preserveScroll: true }}
      onSuccess={() => {
        setText('')
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto'
        }
      }}
      className="w-full"
    >
      {({ processing, errors }) => (
        <div className="flex flex-col gap-1.5">
          <div className="glass-regular flex items-end gap-2 rounded-2xl px-3 py-2.5">
            <Textarea
              ref={(el) => {
                textareaRef.current = el
              }}
              name="text"
              dir="auto"
              rows={1}
              value={text}
              placeholder={t('conversations.chats.composerPlaceholder')}
              aria-label={t('conversations.chats.composerPlaceholder')}
              disabled={processing}
              onChange={(event) => {
                setText(event.target.value)
                grow(event.currentTarget)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }}
              className="min-h-0 max-h-40 flex-1 resize-none overflow-y-auto border-transparent bg-transparent px-1 py-1.5 focus-visible:ring-0"
            />
            <Button
              type="submit"
              size="icon"
              disabled={processing || text.trim().length === 0}
              aria-label={t('conversations.chats.composerSend')}
              title={t('conversations.chats.composerSend')}
              className="shrink-0"
            >
              <Send className="size-4.5" aria-hidden="true" />
            </Button>
          </div>
          {errors.text ? (
            <p role="alert" className={cn('text-destructive px-1 text-xs')}>
              {errors.text}
            </p>
          ) : null}
        </div>
      )}
    </Form>
  )
}
