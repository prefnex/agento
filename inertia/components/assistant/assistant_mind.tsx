import { Form, Link } from '@adonisjs/inertia/react'
import { OpenHead } from '~/components/assistant/assistant_files'
import { MemoryArt, SoulArt, StyleArt } from '~/components/assistant/mind_art'
import type { ChatSidebarDocument, ChatSidebarMemory } from '~/components/chats/sidebar_types'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatNumber } from '~/lib/format'
import { isolate } from '~/lib/i18n'
import { cn } from '~/lib/utils'

const COUNTED = ['fact', 'person', 'commitment', 'preference'] as const

const TILE =
  'mind-tile press focus-visible:ring-ring focus-visible:ring-offset-background flex min-w-0 gap-3 overflow-hidden rounded-2xl px-5 py-3.5 outline-none focus-visible:ring-2 focus-visible:ring-offset-2'

/** A ready-made choice opens with "Personality: serious", and the card already says which. */
const sayingOf = (excerpt: string) => excerpt.replace(/^[^:.]{1,20}:\s*/, '')
/** As long as a ready-made choice: one or two words, said large. */
const SHORT = 20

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
      <div className="flex flex-col gap-3">
        {documents.map((document) => {
          const saying = sayingOf(document.excerpt)
          const Art = document.kind === 'soul' ? SoulArt : StyleArt
          return (
            <div key={document.kind} data-mind={document.kind} className="mind-under">
              <Link
                route="assistant.files.show"
                routeParams={{ file: document.kind }}
                className={cn(TILE, 'items-center')}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="text-[15px] font-semibold text-white/85">
                    {t(`conversations.mind.${document.kind}`)}
                  </span>
                  <span
                    dir="auto"
                    className={
                      saying.length <= SHORT
                        ? 'text-[26px] leading-tight font-bold'
                        : 'line-clamp-3 text-base leading-relaxed font-medium'
                    }
                  >
                    {saying}
                  </span>
                  <span className="text-[13px] text-white/85">{history(document)}</span>
                </span>
                <span className="-me-1 shrink-0">
                  <Art />
                </span>
              </Link>
            </div>
          )
        })}
        <div data-mind="memory" className="mind-under">
          <Link
            route="assistant.files.show"
            routeParams={{ file: 'memory' }}
            className={cn(TILE, 'flex-col')}
          >
            <span className="text-[15px] font-semibold text-white/85">
              {t('conversations.mind.memory')}
            </span>
            <MemoryArt counts={counts} />
            <span className="grid grid-cols-4">
              {COUNTED.map((type, index) => (
                <span
                  key={type}
                  className="flex min-w-0 flex-col items-center text-center text-[13px] text-white/85"
                >
                  <span className="text-[26px] leading-tight font-bold text-white tabular-nums">
                    {formatNumber(counts[index], locale)}
                  </span>
                  {t(`conversations.mind.${type}`)}
                </span>
              ))}
            </span>
          </Link>
        </div>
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
