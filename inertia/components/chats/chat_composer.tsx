import { useRef, useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import { FileText, Plus, Send, X } from 'lucide-react'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import { notifyComposer } from '~/hooks/use_assistant_expression'
import { useTranslation } from '~/hooks/use_translation'
import { formatBytes } from '~/lib/format'
import { cn } from '~/lib/utils'

/** Content-sniffed kinds the server accepts (ACC-33/K090); .doc is excluded. */
const ACCEPTED_FILE_TYPES = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.webp,.txt,.csv,.md'

export interface OutgoingMessage {
  text: string
  fileName: string | null
}

/**
 * The web-chat composer (K089/K090, screens.md §3.4): a glass panel with
 * an auto-growing text box, a "+" file picker, and a send button, in the
 * user's main and side conversations only (PRV-08). Enter sends,
 * Shift+Enter is a new line. With a file chosen it posts to the files
 * route (caption in the same box); without one, to the text route. The
 * microphone waits for the voice decision (T302). Submission is a plain
 * Inertia POST behind the same validation and rate limits as every
 * other dashboard write (RT-01); the reply streams back over Transmit.
 * The box is free for the next message at once; a message that could not
 * be sent comes back to it.
 */
export default function ChatComposer({
  conversationId,
  onSending,
  onSettled,
}: {
  conversationId: string
  /** The message left the box, and shows in the chat until the server has it. */
  onSending: (message: OutgoingMessage) => void
  onSettled: (isSent: boolean) => void
}) {
  const { t, locale } = useTranslation()
  const [text, setText] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const outgoing = useRef({ text: '', isSent: false })
  const [hasFailed, setHasFailed] = useState(false)

  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  const clearFile = () => {
    setSelectedFile(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  return (
    <Form
      route={selectedFile ? 'chats.files.store' : 'chats.messages.store'}
      routeParams={{ id: conversationId }}
      method="post"
      options={{ preserveScroll: true }}
      onStart={() => {
        outgoing.current = { text, isSent: false }
        setHasFailed(false)
        onSending({ text: text.trim(), fileName: selectedFile?.name ?? null })
        setText('')
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto'
        }
      }}
      onSuccess={() => {
        outgoing.current.isSent = true
        notifyComposer('sent')
        clearFile()
      }}
      onFinish={() => {
        const { text: sent, isSent } = outgoing.current
        if (!isSent) {
          setText((next) => (next ? `${sent}\n${next}` : sent))
        }
        setHasFailed(!isSent)
        onSettled(isSent)
      }}
      className="w-full"
    >
      {({ processing, errors, progress }) => {
        const formErrors = errors as Record<string, string | undefined>
        const shownError =
          formErrors.file ??
          formErrors.caption ??
          formErrors.text ??
          (hasFailed ? t('conversations.chats.sendFailed') : undefined)
        const uploadPercent =
          selectedFile && progress?.percentage !== undefined
            ? Math.round(progress.percentage)
            : null
        return (
          <div className="flex flex-col gap-1.5">
            <div className="glass-regular flex flex-col gap-1 rounded-2xl px-3 py-2.5">
              {selectedFile ? (
                <div className="flex items-center gap-2 px-1 pb-1">
                  <span className="bg-background/70 border-border/60 text-foreground inline-flex max-w-full items-center gap-1.5 rounded-pill border px-2.5 py-1 text-xs">
                    <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                    <span dir="auto" className="max-w-56 truncate">
                      {selectedFile.name}
                    </span>
                    <span className="text-muted-foreground shrink-0">
                      {formatBytes(selectedFile.size, locale)}
                    </span>
                    {uploadPercent !== null ? (
                      <span className="text-muted-foreground shrink-0">{uploadPercent}%</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={clearFile}
                      disabled={processing}
                      aria-label={t('conversations.chats.composerRemoveFile')}
                      title={t('conversations.chats.composerRemoveFile')}
                      className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center justify-center disabled:opacity-50"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </div>
              ) : null}
              <div className="flex items-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={processing}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label={t('conversations.chats.composerAttachFile')}
                  title={t('conversations.chats.composerAttachFile')}
                  className="shrink-0"
                >
                  <Plus className="size-5" aria-hidden="true" />
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  name={selectedFile ? 'file' : undefined}
                  accept={ACCEPTED_FILE_TYPES}
                  className="hidden"
                  onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
                />
                <Textarea
                  ref={(el) => {
                    textareaRef.current = el
                  }}
                  name={selectedFile ? 'caption' : 'text'}
                  dir="auto"
                  rows={1}
                  value={text}
                  placeholder={t('conversations.chats.composerPlaceholder')}
                  aria-label={t('conversations.chats.composerPlaceholder')}
                  onChange={(event) => {
                    setText(event.target.value)
                    notifyComposer('typing')
                    grow(event.currentTarget)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      if (!processing) {
                        event.currentTarget.form?.requestSubmit()
                      }
                    }
                  }}
                  className="min-h-0 max-h-40 flex-1 resize-none overflow-y-auto border-transparent bg-transparent px-1 py-1.5 focus-visible:ring-0"
                />
                <Button
                  type="submit"
                  size="icon"
                  disabled={processing || (text.trim().length === 0 && !selectedFile)}
                  aria-label={t('conversations.chats.composerSend')}
                  title={t('conversations.chats.composerSend')}
                  className="shrink-0"
                >
                  <Send className="size-4.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
            {shownError ? (
              <p role="alert" className={cn('text-destructive px-1 text-xs')}>
                {shownError}
              </p>
            ) : null}
          </div>
        )
      }}
    </Form>
  )
}
