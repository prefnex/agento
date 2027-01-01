import type { ReactNode } from 'react'
import { Form, Link } from '@adonisjs/inertia/react'
import { OpenHead, fileName, type AssistantFile } from '~/components/assistant/assistant_files'
import { MemoryArt, SoulArt, StyleArt } from '~/components/assistant/mind_art'
import type { ChatSidebarDocument, ChatSidebarMemory } from '~/components/chats/sidebar_types'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatNumber } from '~/lib/format'
import { isolate } from '~/lib/i18n'
import { cn } from '~/lib/utils'

const COUNTED = ['fact', 'person', 'commitment', 'preference'] as const

function FileTile({
  file,
  counts = [],
  className,
  children,
}: {
  file: AssistantFile
  counts?: readonly number[]
  className?: string
  children: ReactNode
}) {
  return (
    <Link
      route="assistant.files.show"
      routeParams={{ file }}
      data-mind={file}
      className={cn(
        'mind-tile press border-border shadow-elevation-1 focus-visible:ring-ring flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-4 outline-none focus-visible:ring-2',
        className
      )}
    >
      <span className="flex justify-center py-1">
        {file === 'soul' && <SoulArt />}
        {file === 'style' && <StyleArt />}
        {file === 'memory' && <MemoryArt counts={counts} />}
      </span>
      <bdi className="text-mind text-xs font-semibold tracking-wider">{fileName(file)}</bdi>
      {children}
    </Link>
  )
}

/** Takes the place of the assistant's portrait while the panel shows what is in his head. */
export function MindHead({
  name,
  avatarPreset,
  onMeet,
}: {
  name: string
  avatarPreset: string
  /** Opens the welcome again (ACC-47). */
  onMeet?: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center pb-2">
      <OpenHead avatarPreset={avatarPreset} size={208} />
      <h2 dir="auto" className="font-semibold">
        {name}
      </h2>
      <Link
        route="settings.assistant.show"
        className={buttonVariants({ variant: 'link', size: 'sm' })}
      >
        {t('conversations.mind.settings')}
      </Link>
      {onMeet ? (
        <Button type="button" variant="secondary" size="sm" onClick={onMeet}>
          {t('conversations.mind.meet')}
        </Button>
      ) : null}
    </div>
  )
}

/** What is in the assistant's head: a real line from each of his files (ACC-45, MEM-10). */
export default function AssistantMind({
  name,
  documents,
  memory,
}: {
  name: string
  documents: ChatSidebarDocument[]
  memory?: ChatSidebarMemory
}) {
  const { t, locale } = useTranslation()
  const counts = COUNTED.map((type) => memory?.counts[type] ?? 0)
  const waiting = memory?.latest?.pending ? memory.latest : null

  const history = ({ author, updatedAt }: ChatSidebarDocument) =>
    author === 'default' || !updatedAt
      ? t('conversations.mind.byDefault')
      : t(`conversations.mind.${author === 'user' ? 'byUser' : 'byAssistant'}`, {
          name: isolate(name),
          date: formatDate(updatedAt, locale, { day: 'numeric', month: 'long' }),
        })

  return (
    <div className="flex flex-col gap-4">
      <div className="grid w-full grid-cols-2 gap-3">
        {documents.map((document) => (
          <FileTile key={document.kind} file={document.kind}>
            <span dir="auto" className="line-clamp-4 flex-1 text-sm leading-relaxed">
              {document.excerpt}
            </span>
            <span className="text-muted-foreground text-xs">{history(document)}</span>
          </FileTile>
        ))}
        <FileTile file="memory" counts={counts} className="col-span-2">
          <span className="grid grid-cols-4">
            {COUNTED.map((type, index) => (
              <span
                key={type}
                className="text-muted-foreground flex min-w-0 flex-col items-center text-center text-xs"
              >
                <span className="text-foreground text-xl font-semibold tabular-nums">
                  {formatNumber(counts[index], locale)}
                </span>
                {t(`conversations.mind.${type}`)}
              </span>
            ))}
          </span>
        </FileTile>
      </div>

      {waiting ? (
        <section className="bg-muted flex w-full flex-col gap-3 rounded-xl p-4">
          <h4 className="text-muted-foreground text-xs font-medium">
            {t('conversations.mind.waiting')}
          </h4>
          <p dir="auto" className="text-sm leading-relaxed">
            {waiting.content}
          </p>
          <div className="flex gap-2">
            <Form
              route="memory.confirmPending"
              routeParams={{ id: waiting.id }}
              method="patch"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" variant="secondary" size="sm" disabled={processing}>
                  {t('conversations.mind.confirm')}
                </Button>
              )}
            </Form>
            <Form
              route="memory.dismissPending"
              routeParams={{ id: waiting.id }}
              method="delete"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" variant="ghost" size="sm" disabled={processing}>
                  {t('conversations.mind.dismiss')}
                </Button>
              )}
            </Form>
          </div>
        </section>
      ) : null}
    </div>
  )
}
