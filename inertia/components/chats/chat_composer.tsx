import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { useRouter } from '@adonisjs/inertia/react'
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
import ComposerFace from '~/components/chats/composer_face'
import ImageEditor from '~/components/chats/image_editor'
import ThinkingLevel from '~/components/chats/thinking_level'
import VoiceConversation from '~/components/chats/voice_conversation'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import { notifyComposer } from '~/hooks/use_assistant_expression'
import { useTranslation } from '~/hooks/use_translation'
import { useVoiceConversation } from '~/hooks/use_voice_conversation'
import { MOST_FILES } from '~/lib/chat_feed'
import { formatBytes, formatNumber } from '~/lib/format'
import { isPicture } from '~/lib/image_marks'
import { cn } from '~/lib/utils'
import type { Data } from '@generated/data'

/** Content-sniffed kinds the server accepts (ACC-33/K090); .doc is excluded. */
const ACCEPTED_FILE_TYPES = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.webp,.txt,.csv,.md'

export interface OutgoingMessage {
  text: string
  /** A picture shows in the chat from here, which keeps it once it is sent. */
  files: { name: string; pictureUrl: string | null }[]
}

interface ChosenFile {
  id: number
  file: File
  pictureUrl: string | null
}

const chosenFile = (id: number, file: File): ChosenFile => ({
  id,
  file,
  pictureUrl: isPicture(file) ? URL.createObjectURL(file) : null,
})

const forget = ({ pictureUrl }: ChosenFile) => {
  if (pictureUrl) URL.revokeObjectURL(pictureUrl)
}

/** What the welcome starts in the box (ACC-47). */
export interface ComposerControls {
  talk: () => void
  focus: () => void
  /** Puts words in the box, for the user to send. */
  write: (text: string) => void
  /** Opens a picture of the chat to draw on, and puts it in the box. */
  draw: (picture: File) => void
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
 * with the text. "+" opens its choices inside the box: files, or the
 * opening words of a request. Enter sends, Shift+Enter is a new line. Files go
 * to the files route one after another, the words with the last one, which
 * starts the reply to all of them (ACC-51); words alone go to the text route.
 * An empty box offers a voice conversation in the place of sending, when the
 * server has one (ACC-38). Each is a plain Inertia POST behind the same
 * validation and rate limits as every other dashboard write (RT-01); the reply
 * streams back over Transmit.
 * The box is free for the next message at once; a message that could not
 * be sent comes back to it.
 */
export default function ChatComposer({
  conversationId,
  avatarPreset,
  hasFace,
  level,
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
  avatarPreset: string
  /** He peeks over the box, unless he is in the welcome above it. */
  hasFace: boolean
  level: Data.Chats.ChatConversation['thinkingLevel']
  status: AssistantStatusState
  /** He is on a message of this chat, up to the end of his reply. */
  isWorking: boolean
  voiceAvailable: boolean
  /** The newest message of the chat: during a voice conversation, what was said last. */
  lastMessage: { id: string; content: string | null } | null
  /** The message left the box, and shows in the chat until the server has it. */
  onSending: (message: OutgoingMessage) => void
  /** Of the file that is going up now. */
  onUploading: (percent: number | null) => void
  /** With how many files, the last ones, did not go. */
  onSettled: (isSent: boolean, unsentFiles: number) => void
  controls?: Ref<ComposerControls>
}) {
  const { t, locale } = useTranslation()
  const [text, setText] = useState('')
  const router = useRouter()
  const [files, setFiles] = useState<ChosenFile[]>([])
  const [editingId, setEditingId] = useState<number | null>(null)
  const fileCount = useRef(0)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [isSending, setIsSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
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
    setProblem(null)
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

  const addFiles = (added: readonly File[]) => {
    const room = MOST_FILES - files.length
    setProblem(
      added.length > room
        ? t('conversations.chats.tooManyFiles', { count: formatNumber(MOST_FILES, locale) })
        : null
    )
    setFiles([
      ...files,
      ...added.slice(0, room).map((file) => chosenFile(++fileCount.current, file)),
    ])
  }

  const draw = (picture: File) => {
    if (files.length >= MOST_FILES) {
      addFiles([picture])
      return
    }
    const added = chosenFile(++fileCount.current, picture)
    setFiles([...files, added])
    setEditingId(added.id)
  }

  const removeFile = (removed: ChosenFile) => {
    forget(removed)
    setFiles(files.filter(({ id }) => id !== removed.id))
  }

  useImperativeHandle(controls, () => ({
    talk,
    focus: () => textareaRef.current?.focus(),
    write: startWith,
    draw,
  }))

  /** What was wrong, or null when it is sent. */
  const post = (
    route: 'chats.files.store' | 'chats.messages.store',
    data: Record<string, string | boolean | File>
  ): Promise<Record<string, string> | null> =>
    new Promise((resolve) => {
      let refusal: Record<string, string> | null = {}
      router.post({ route, routeParams: { id: conversationId } }, data, {
        preserveScroll: true,
        preserveState: true,
        onProgress: (progress) => {
          if (progress?.percentage !== undefined) onUploading(Math.round(progress.percentage))
        },
        onSuccess: () => {
          refusal = null
        },
        onError: (errors) => {
          refusal = errors
        },
        onFinish: () => resolve(refusal),
      })
    })

  const send = async () => {
    const words = text.trim()
    if (isSending || (!words && files.length === 0)) {
      return
    }
    setIsSending(true)
    setProblem(null)
    setIsMenuOpen(false)
    voice.clearEnding()
    onSending({
      text: words,
      files: files.map(({ file, pictureUrl }) => ({ name: file.name, pictureUrl })),
    })
    setText('')
    setFiles([])
    setSends((count) => count + 1)

    let refusal: Record<string, string> | null = null
    let sent = 0
    if (files.length === 0) {
      refusal = await post('chats.messages.store', { text: words })
    }
    for (const { file } of files) {
      const isLast = sent === files.length - 1
      onUploading(null)
      refusal = await post('chats.files.store', {
        file,
        ...(isLast ? {} : { hasMore: true }),
        ...(isLast && words ? { caption: words } : {}),
      })
      if (refusal) break
      sent += 1
    }

    if (refusal) {
      const { file, caption, text: ofText } = refusal
      setProblem(file ?? caption ?? ofText ?? t('conversations.chats.sendFailed'))
      const unsent = files.slice(sent)
      setFiles((next) => [...unsent, ...next].slice(0, MOST_FILES))
      setText((next) => [words, next].filter(Boolean).join('\n'))
    } else {
      notifyComposer('sent')
    }
    setIsSending(false)
    onSettled(refusal === null, files.length - sent)
  }

  const shownProblem =
    problem ??
    (voice.ending
      ? (voice.ending.message ?? t(`conversations.voice.ended.${voice.ending.reason}`))
      : null)
  const editing = files.find(({ id }) => id === editingId)

  return (
    <form
      className="w-full"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <div className="flex flex-col">
        {hasFace && !isTalking ? (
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
          className="bg-card border-border focus-within:border-foreground/25 pointer-events-auto flex flex-col gap-1.5 rounded-2xl border p-2.5 transition-colors"
        >
          {isTalking ? (
            <VoiceConversation
              voice={voice}
              avatarPreset={hasFace ? avatarPreset : null}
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
                      onClick={() => startWith(t(`conversations.chats.composerOption.${key}Start`))}
                    />
                  ))}
                </div>
              ) : null}
              {files.length > 0 ? (
                <ul className="flex flex-wrap gap-2 px-0.5 pb-1">
                  {files.map((chosen) => (
                    <FileTile
                      key={chosen.id}
                      chosen={chosen}
                      onEdit={() => setEditingId(chosen.id)}
                      onRemove={() => removeFile(chosen)}
                    />
                  ))}
                </ul>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILE_TYPES}
                className="hidden"
                onChange={(event) => {
                  addFiles([...(event.target.files ?? [])])
                  // The same file can be chosen again after it is removed.
                  event.target.value = ''
                }}
              />
              <Textarea
                ref={(el) => {
                  textareaRef.current = el
                }}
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
                    send()
                  }
                }}
                className="max-h-42 min-h-11 resize-none overflow-y-auto border-transparent bg-transparent px-2.5 py-2 text-base focus-visible:bg-transparent focus-visible:ring-0"
              />
              <div className="flex items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setIsMenuOpen((open) => !open)}
                  aria-expanded={isMenuOpen}
                  aria-controls={isMenuOpen ? menuId : undefined}
                  aria-label={t('conversations.chats.composerAdd')}
                  title={t('conversations.chats.composerAdd')}
                  className="size-11 rounded-full"
                >
                  <Plus
                    className={cn(
                      'size-5 transition-transform motion-reduce:transition-none',
                      isMenuOpen && 'rotate-45'
                    )}
                    aria-hidden="true"
                  />
                </Button>
                <ThinkingLevel
                  key={conversationId}
                  conversationId={conversationId}
                  level={level}
                  avatarPreset={avatarPreset}
                />
                <span className="flex-1" />
                {voiceAvailable && !text && files.length === 0 ? (
                  <Button
                    ref={voiceButtonRef}
                    type="button"
                    size="icon"
                    aria-label={t('conversations.voice.start')}
                    title={t('conversations.voice.start')}
                    onClick={talk}
                    className="bg-foreground text-background hover:bg-foreground/90 size-11 rounded-full"
                  >
                    <AudioLines className="size-5" aria-hidden="true" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    size="icon"
                    disabled={isSending || (text.trim().length === 0 && files.length === 0)}
                    aria-label={t('conversations.chats.composerSend')}
                    title={t('conversations.chats.composerSend')}
                    className="bg-foreground text-background hover:bg-foreground/90 size-11 rounded-full"
                  >
                    <ArrowUp className="size-5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
        {editing?.pictureUrl ? (
          <ImageEditor
            file={editing.file}
            url={editing.pictureUrl}
            onClose={() => setEditingId(null)}
            onDone={(edited) => {
              forget(editing)
              setFiles(
                files.map((chosen) =>
                  chosen.id === editing.id ? chosenFile(chosen.id, edited) : chosen
                )
              )
              setEditingId(null)
              textareaRef.current?.focus()
            }}
          />
        ) : null}
        {shownProblem ? (
          <p role="alert" className="text-destructive pointer-events-auto px-1 pt-1.5 text-xs">
            {shownProblem}
          </p>
        ) : null}
      </div>
    </form>
  )
}

/** A file in the box: a picture as itself, which opens to draw on, or a name. */
function FileTile({
  chosen: { file, pictureUrl },
  onEdit,
  onRemove,
}: {
  chosen: ChosenFile
  onEdit: () => void
  onRemove: () => void
}) {
  const { t, locale } = useTranslation()
  return (
    <li
      className={cn(
        'bg-muted group/tile relative h-19 overflow-hidden rounded-2xl',
        pictureUrl ? 'w-19' : 'flex max-w-64 items-center gap-2.5 ps-3.5 pe-9'
      )}
    >
      {pictureUrl ? (
        <button
          type="button"
          onClick={onEdit}
          aria-label={t('conversations.chats.editor.open')}
          title={t('conversations.chats.editor.open')}
          className="focus-visible:ring-ring relative size-full outline-none focus-visible:ring-2 focus-visible:ring-inset"
        >
          <img src={pictureUrl} alt={file.name} className="size-full object-cover" />
          <span className="absolute inset-0 grid place-items-center bg-black/45 text-white opacity-0 transition-opacity group-focus-within/tile:opacity-100 group-hover/tile:opacity-100">
            <PenLine className="size-5" aria-hidden="true" />
          </span>
        </button>
      ) : (
        <>
          <FileText className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <bdi className="block truncate text-sm">{file.name}</bdi>
            <span className="text-muted-foreground block text-xs">
              {formatBytes(file.size, locale)}
            </span>
          </span>
        </>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('conversations.chats.composerRemoveFile')}
        title={t('conversations.chats.composerRemoveFile')}
        className="focus-visible:ring-ring absolute end-1 top-1 grid size-6 place-items-center rounded-full bg-white text-black outline-none after:absolute after:-inset-1.5 focus-visible:ring-2"
      >
        <X className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
      </button>
    </li>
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
