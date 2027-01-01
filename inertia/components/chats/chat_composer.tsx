import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Form } from '@adonisjs/inertia/react'
import {
  ArrowUp,
  AudioLines,
  Bell,
  FileText,
  FolderLock,
  Image,
  ListChecks,
  PenLine,
  Plug,
  Plus,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'
import { UploadProgress } from '~/components/chats/attachment'
import ComposerFace from '~/components/chats/composer_face'
import ImageEditor from '~/components/chats/image_editor'
import VoiceConversation from '~/components/chats/voice_conversation'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import { notifyComposer } from '~/hooks/use_assistant_expression'
import { useTranslation } from '~/hooks/use_translation'
import { useVoiceConversation } from '~/hooks/use_voice_conversation'
import { formatBytes } from '~/lib/format'
import { isPicture } from '~/lib/image_marks'
import { cn } from '~/lib/utils'

/** Content-sniffed kinds the server accepts (ACC-33/K090); .doc is excluded. */
const ACCEPTED_FILE_TYPES = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.webp,.txt,.csv,.md'

export interface OutgoingMessage {
  text: string
  fileName: string | null
  /** Shows the picture in the chat, which keeps it once it is sent. */
  pictureUrl: string | null
}

/** What the welcome starts in the box (ACC-47). */
export interface ComposerControls {
  talk: () => void
  focus: () => void
  /** Puts words in the box, for the user to send. */
  write: (text: string) => void
}

/** About seven lines; past it the text scrolls inside the box. */
const MAX_TEXT_HEIGHT_PX = 168

/** What "+" can start a message about: each one is something the assistant has a tool for. */
const STARTERS = [
  { key: 'vault', icon: FolderLock },
  { key: 'service', icon: Plug },
  { key: 'task', icon: ListChecks },
  { key: 'reminder', icon: Bell },
] as const satisfies readonly { key: string; icon: LucideIcon }[]

/**
 * The web-chat composer (K089/K090, screens.md §3.4): a glass box the
 * assistant peeks over, with the text on top and the buttons below, in
 * the user's main and side conversations only (PRV-08). It grows upward
 * with the text. "+" opens its choices inside the box: a file, or the
 * opening words of a request. Enter sends, Shift+Enter is a new line. With a file chosen it posts to the files
 * route (caption in the same box); without one, to the text route. An
 * empty box offers a voice conversation in the place of sending, when the
 * server has one (ACC-38). Submission is a plain
 * Inertia POST behind the same validation and rate limits as every
 * other dashboard write (RT-01); the reply streams back over Transmit.
 * The box is free for the next message at once; a message that could not
 * be sent comes back to it.
 */
export default function ChatComposer({
  conversationId,
  avatarPreset,
  status,
  isWorking,
  voiceAvailable,
  lastMessage,
  onSending,
  onUploading,
  onSettled,
  controls,
}: {
  conversationId: string
  /** The face that peeks over the box. Null while he is in the welcome above it. */
  avatarPreset: string | null
  status: AssistantStatusState
  /** He is on a message of this chat, up to the end of his reply. */
  isWorking: boolean
  voiceAvailable: boolean
  /** The newest message of the chat: during a voice conversation, what was said last. */
  lastMessage: { id: string; content: string | null } | null
  /** The message left the box, and shows in the chat until the server has it. */
  onSending: (message: OutgoingMessage) => void
  onUploading: (percent: number) => void
  onSettled: (isSent: boolean) => void
  controls?: Ref<ComposerControls>
}) {
  const { t, locale } = useTranslation()
  const [text, setText] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [pictureUrl, setPictureUrl] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const outgoing = useRef({ text: '', isSent: false })
  const [hasFailed, setHasFailed] = useState(false)
  const [sends, setSends] = useState(0)

  const voice = useVoiceConversation(conversationId)
  const isTalking = voice.phase !== null
  const [talkedAfterId, setTalkedAfterId] = useState<string | null>(null)
  const voiceButtonRef = useRef<HTMLButtonElement | null>(null)
  const wasTalking = useRef(false)
  useEffect(() => {
    if (wasTalking.current && !isTalking) voiceButtonRef.current?.focus({ preventScroll: true })
    wasTalking.current = isTalking
  }, [isTalking])

  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  const talk = () => {
    setIsMenuOpen(false)
    setHasFailed(false)
    setTalkedAfterId(lastMessage?.id ?? null)
    voice.start()
  }
  // Also covers text that did not come from typing: a starter, or a message that came back.
  useEffect(() => {
    const el = textareaRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, MAX_TEXT_HEIGHT_PX)}px`
    }
  }, [text])

  useEffect(() => {
    if (!isMenuOpen) {
      return
    }
    const closeOutside = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) {
        setIsMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [isMenuOpen])

  const startWith = (opening: string) => {
    setIsMenuOpen(false)
    setText((current) => `${opening} ${current}`)
    notifyComposer('typing')
    requestAnimationFrame(() => {
      const el = textareaRef.current
      el?.focus()
      el?.setSelectionRange(el.value.length, el.value.length)
    })
  }

  useImperativeHandle(controls, () => ({
    talk,
    focus: () => textareaRef.current?.focus(),
    write: startWith,
  }))

  const chooseFile = (file: File | null) => {
    if (pictureUrl) URL.revokeObjectURL(pictureUrl)
    setPictureUrl(isPicture(file) ? URL.createObjectURL(file) : null)
    setSelectedFile(file)
  }

  /** Its picture belongs to the chat by now, so the address stays. */
  const forgetSentFile = () => {
    setPictureUrl(null)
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
      // The input still holds the picture as it was before the drawing.
      transform={(data) => (selectedFile ? { ...data, file: selectedFile } : data)}
      onStart={() => {
        outgoing.current = { text, isSent: false }
        setHasFailed(false)
        voice.clearEnding()
        onSending({
          text: text.trim(),
          fileName: selectedFile?.name ?? null,
          pictureUrl,
        })
        setText('')
        setSends((count) => count + 1)
        setIsMenuOpen(false)
      }}
      onProgress={(progress) => {
        if (selectedFile && progress?.percentage !== undefined) {
          onUploading(Math.round(progress.percentage))
        }
      }}
      onSuccess={() => {
        outgoing.current.isSent = true
        notifyComposer('sent')
        forgetSentFile()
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
          (hasFailed ? t('conversations.chats.sendFailed') : undefined) ??
          (voice.ending
            ? (voice.ending.message ?? t(`conversations.voice.ended.${voice.ending.reason}`))
            : undefined)
        const uploadPercent =
          selectedFile && progress?.percentage !== undefined
            ? Math.round(progress.percentage)
            : null
        return (
          <div className="flex flex-col">
            {avatarPreset !== null && !isTalking ? (
              <ComposerFace
                key={conversationId}
                avatarPreset={avatarPreset}
                paused={status === 'paused'}
                working={isWorking}
                text={text}
                sends={sends}
                textarea={textareaRef}
              />
            ) : null}
            <div
              ref={boxRef}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && isMenuOpen) {
                  event.stopPropagation()
                  setIsMenuOpen(false)
                  textareaRef.current?.focus()
                }
              }}
              className="glass-regular pointer-events-auto flex flex-col gap-1 rounded-2xl p-2"
            >
              {isTalking ? (
                <VoiceConversation
                  voice={voice}
                  avatarPreset={avatarPreset}
                  lastSaid={
                    lastMessage && lastMessage.id !== talkedAfterId ? lastMessage.content : null
                  }
                />
              ) : (
                <>
                  {isMenuOpen ? (
                    <div
                      id={menuId}
                      role="group"
                      aria-label={t('conversations.chats.composerAdd')}
                      className="border-border/60 mb-1 grid grid-cols-2 gap-0.5 border-b pb-2"
                    >
                      <ComposerOption
                        icon={Image}
                        label={t('conversations.chats.composerOption.file')}
                        hint={t('conversations.chats.composerOption.fileHint')}
                        disabled={processing}
                        onClick={() => {
                          setIsMenuOpen(false)
                          fileInputRef.current?.click()
                        }}
                      />
                      {STARTERS.map(({ key, icon }) => (
                        <ComposerOption
                          key={key}
                          icon={icon}
                          label={t(`conversations.chats.composerOption.${key}`)}
                          hint={t(`conversations.chats.composerOption.${key}Hint`)}
                          onClick={() =>
                            startWith(t(`conversations.chats.composerOption.${key}Start`))
                          }
                        />
                      ))}
                    </div>
                  ) : null}
                  {selectedFile ? (
                    <div className="flex items-end gap-2 px-1 pb-1">
                      {pictureUrl ? (
                        <button
                          type="button"
                          disabled={processing}
                          onClick={() => setIsEditing(true)}
                          aria-label={t('conversations.chats.editor.open')}
                          title={t('conversations.chats.editor.open')}
                          className="border-border/60 focus-visible:ring-ring relative size-20 shrink-0 overflow-hidden rounded-xl border outline-none focus-visible:ring-2"
                        >
                          <img src={pictureUrl} alt="" className="size-full object-cover" />
                          {processing ? (
                            <UploadProgress percent={uploadPercent} />
                          ) : (
                            <span className="absolute end-1 bottom-1 grid size-6 place-items-center rounded-full bg-black/60 text-white">
                              <PenLine className="size-3.5" aria-hidden="true" />
                            </span>
                          )}
                        </button>
                      ) : null}
                      <span className="bg-background/70 border-border/60 text-foreground inline-flex max-w-full items-center gap-1.5 rounded-pill border px-2.5 py-1 text-xs">
                        {pictureUrl ? null : (
                          <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span dir="auto" className="max-w-56 truncate">
                          {selectedFile.name}
                        </span>
                        <span className="text-muted-foreground shrink-0">
                          {formatBytes(selectedFile.size, locale)}
                        </span>
                        {uploadPercent !== null && !pictureUrl ? (
                          <span className="text-muted-foreground shrink-0">{uploadPercent}%</span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            chooseFile(null)
                            if (fileInputRef.current) fileInputRef.current.value = ''
                          }}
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
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    className="hidden"
                    onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
                  />
                  <Textarea
                    ref={(el) => {
                      textareaRef.current = el
                    }}
                    name={selectedFile ? 'caption' : 'text'}
                    // `auto` on an empty box would put the Arabic placeholder on the left.
                    dir={text ? 'auto' : undefined}
                    rows={1}
                    value={text}
                    placeholder={t('conversations.chats.composerPlaceholder')}
                    aria-label={t('conversations.chats.composerPlaceholder')}
                    onChange={(event) => {
                      setText(event.target.value)
                      notifyComposer('typing')
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        if (!processing) {
                          event.currentTarget.form?.requestSubmit()
                        }
                      }
                    }}
                    className="max-h-42 min-h-11 resize-none overflow-y-auto border-transparent bg-transparent px-2.5 py-2.5 focus-visible:bg-transparent focus-visible:ring-0"
                  />
                  <div className="flex items-center justify-between">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      onClick={() => setIsMenuOpen((open) => !open)}
                      aria-expanded={isMenuOpen}
                      aria-controls={isMenuOpen ? menuId : undefined}
                      aria-label={t('conversations.chats.composerAdd')}
                      title={t('conversations.chats.composerAdd')}
                      className="rounded-full"
                    >
                      <Plus
                        className={cn(
                          'size-5 transition-transform motion-reduce:transition-none',
                          isMenuOpen && 'rotate-45'
                        )}
                        aria-hidden="true"
                      />
                    </Button>
                    {voiceAvailable && !text && !selectedFile ? (
                      <Button
                        ref={voiceButtonRef}
                        type="button"
                        size="icon"
                        aria-label={t('conversations.voice.start')}
                        title={t('conversations.voice.start')}
                        onClick={talk}
                        className="rounded-full"
                      >
                        <AudioLines className="size-5" aria-hidden="true" />
                      </Button>
                    ) : (
                      <Button
                        type="submit"
                        size="icon"
                        disabled={processing || (text.trim().length === 0 && !selectedFile)}
                        aria-label={t('conversations.chats.composerSend')}
                        title={t('conversations.chats.composerSend')}
                        className="rounded-full"
                      >
                        <ArrowUp className="size-5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
            {isEditing && pictureUrl && selectedFile ? (
              <ImageEditor
                file={selectedFile}
                url={pictureUrl}
                onClose={() => setIsEditing(false)}
                onDone={(edited) => {
                  chooseFile(edited)
                  setIsEditing(false)
                  textareaRef.current?.focus()
                }}
              />
            ) : null}
            {shownError ? (
              <p role="alert" className="text-destructive pointer-events-auto px-1 pt-1.5 text-xs">
                {shownError}
              </p>
            ) : null}
          </div>
        )
      }}
    </Form>
  )
}

function ComposerOption({
  icon: Icon,
  label,
  hint,
  disabled,
  onClick,
}: {
  icon: LucideIcon
  label: string
  hint: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="hover:bg-muted focus-visible:ring-ring flex min-h-12 items-center gap-3 rounded-xl p-2 text-start outline-none focus-visible:ring-2 disabled:opacity-50"
    >
      <span className="bg-brand/10 text-brand grid size-9 shrink-0 place-items-center rounded-lg">
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="text-foreground block text-sm font-medium">{label}</span>
        <span className="text-muted-foreground block text-xs">{hint}</span>
      </span>
    </button>
  )
}
