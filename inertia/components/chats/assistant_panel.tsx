import { useState, type ReactNode } from 'react'
import { Form, Link } from '@adonisjs/inertia/react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { AssistantStatusState } from '~/components/assistant/assistant_avatar'
import AssistantHero from '~/components/assistant/assistant_hero'
import type {
  ChatSidebarDocument,
  ChatSidebarMemory,
  ChatSidebarReminder,
} from '~/components/chats/sidebar_types'
import { Button, buttonVariants } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatNumber } from '~/lib/format'
import { isolate } from '~/lib/i18n'
import { reminderGroups } from '~/lib/reminder_groups'
import { cn } from '~/lib/utils'

const TABS = ['about', 'approvals', 'dates'] as const
type Tab = (typeof TABS)[number]

/** A ready-made document opens with "Personality: serious", and its row already says which. */
const sayingOf = (excerpt: string) => excerpt.replace(/^[^:.]{1,20}:\s*/, '')
const SHORT = 24

const HAS_A_DAY = new Set(['weekly', 'monthly', 'yearly', 'repeated'])

const ROW =
  'border-border flex min-h-13 items-center gap-3 border-b py-2.5 last:border-b-0 text-base'
const TEXT_LINK = 'text-brand inline-flex min-h-11 items-center text-[15px] hover:underline'

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="px-6 pt-5.5">
      {title ? <h3 className="text-muted-foreground mb-1 text-sm font-medium">{title}</h3> : null}
      {children}
    </section>
  )
}

function About({
  documents,
  memory,
  onMeet,
}: {
  documents: readonly ChatSidebarDocument[]
  memory?: ChatSidebarMemory
  onMeet?: () => void
}) {
  const { t, locale, direction } = useTranslation()
  const Chevron = direction === 'rtl' ? ChevronLeft : ChevronRight
  const waiting = memory?.latest?.pending ? memory.latest : null
  const total = memory ? Object.values(memory.counts).reduce((sum, count) => sum + count, 0) : 0
  return (
    <>
      {documents.length > 0 ? (
        <Section title={t('conversations.panel.manner')}>
          {documents.map(({ kind, excerpt }) => {
            const saying = sayingOf(excerpt)
            const isShort = saying.length <= SHORT
            return (
              <Link
                key={kind}
                route="assistant.files.show"
                routeParams={{ file: kind }}
                className={cn(ROW, 'group')}
              >
                <span className={cn('min-w-0 flex-1', isShort && 'flex justify-between gap-3')}>
                  <span className="block">{t(`conversations.panel.${kind}`)}</span>
                  <span
                    dir="auto"
                    className={cn('text-muted-foreground', !isShort && 'line-clamp-2 text-sm')}
                  >
                    {saying}
                  </span>
                </span>
                <Chevron
                  aria-hidden="true"
                  className="text-muted-foreground group-hover:text-foreground size-4 shrink-0"
                />
              </Link>
            )
          })}
        </Section>
      ) : null}

      <Section title={t('conversations.panel.knows')}>
        {memory && memory.known.length > 0 ? (
          memory.known.map((known, index) => (
            <p key={index} dir="auto" className={ROW}>
              {known}
            </p>
          ))
        ) : (
          <p className="text-muted-foreground py-2.5 text-[15px]">
            {t('conversations.panel.knowsNothing')}
          </p>
        )}
        <Link
          route="assistant.files.show"
          routeParams={{ file: 'memory' }}
          className={cn(TEXT_LINK, 'mt-1')}
        >
          {total > 0
            ? t('conversations.panel.knowsAll', { number: formatNumber(total, locale) })
            : t('conversations.panel.knowsOpen')}
        </Link>
      </Section>

      {waiting ? (
        <Section title={t('conversations.panel.asks')}>
          <p dir="auto" className="pt-1.5 pb-3">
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
                <Button
                  type="submit"
                  disabled={processing}
                  className="bg-foreground text-background hover:bg-foreground/90 rounded-full"
                >
                  {t('conversations.panel.save')}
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
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={processing}
                  className="rounded-full"
                >
                  {t('conversations.panel.dismiss')}
                </Button>
              )}
            </Form>
          </div>
        </Section>
      ) : null}

      {onMeet ? (
        <div className="mt-auto px-6 pt-6 pb-5">
          <button
            type="button"
            onClick={onMeet}
            className="text-muted-foreground hover:text-foreground min-h-11 text-[15px]"
          >
            {t('conversations.panel.meet')}
          </button>
        </div>
      ) : null}
    </>
  )
}

function Approvals({ count }: { count: number }) {
  const { t, locale } = useTranslation()
  return (
    <Section>
      <p className="font-semibold">
        {count > 0
          ? t('conversations.panel.waiting', { count, number: formatNumber(count, locale) })
          : t('conversations.panel.nothingWaits')}
      </p>
      <p className="text-muted-foreground mt-1 text-[15px] leading-relaxed">
        {t('conversations.panel.approvalsAbout')}
      </p>
      {count > 0 ? (
        <Link
          route="tasks.index"
          className={cn(buttonVariants({ variant: 'secondary' }), 'mt-4 rounded-full')}
        >
          {t('conversations.panel.review')}
        </Link>
      ) : null}
    </Section>
  )
}

function Dates({ reminders }: { reminders: readonly ChatSidebarReminder[] }) {
  const { t, locale } = useTranslation()
  if (reminders.length === 0) {
    return (
      <Section>
        <p className="font-semibold">{t('conversations.panel.noDates')}</p>
        <p className="text-muted-foreground mt-1 text-[15px] leading-relaxed">
          {t('conversations.panel.noDatesAbout')}
        </p>
      </Section>
    )
  }
  const title = (group: string, first: string | null) =>
    /^\d/.test(group) && first
      ? formatDate(first, locale, { weekday: 'long', day: 'numeric', month: 'long' })
      : t(`conversations.panel.when.${group}`)
  return (
    <>
      {reminderGroups(reminders, new Date()).map(({ group, items }) => (
        <Section key={group} title={title(group, items[0].nextFireAt)}>
          {items.map(({ id, body, nextFireAt }) => (
            <div key={id} className={ROW}>
              <p dir="auto" className="min-w-0 flex-1">
                {body}
              </p>
              {nextFireAt ? (
                <time dateTime={nextFireAt} className="text-muted-foreground shrink-0 tabular-nums">
                  {formatDate(nextFireAt, locale, {
                    // The group does not say which day of its week or month.
                    ...(HAS_A_DAY.has(group) ? { day: 'numeric', month: 'short' } : {}),
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </time>
              ) : null}
            </div>
          ))}
        </Section>
      ))}
      <Section>
        <Link route="tasks.index" className={TEXT_LINK}>
          {t('conversations.panel.allDates')}
        </Link>
      </Section>
    </>
  )
}

/** Who the assistant is, what waits for the user, and what is coming, beside the chat. */
export default function AssistantPanel({
  name,
  avatarPreset,
  status,
  draftText,
  documents,
  memory,
  approvalsCount,
  reminders,
  onMeet,
  onClose,
}: {
  name: string
  avatarPreset: string | null
  status: AssistantStatusState
  draftText: string | null
  documents: readonly ChatSidebarDocument[]
  memory?: ChatSidebarMemory
  approvalsCount: number
  reminders: readonly ChatSidebarReminder[]
  /** Opens the welcome again (ACC-47). */
  onMeet?: () => void
  onClose: () => void
}) {
  const { t, locale } = useTranslation()
  const [tab, setTab] = useState<Tab>('about')
  const close = (
    <button
      type="button"
      onClick={onClose}
      aria-label={t('conversations.panel.close')}
      title={t('conversations.panel.close')}
      className="hover:bg-muted focus-visible:ring-ring grid size-11 shrink-0 place-items-center self-start rounded-full transition-colors outline-none focus-visible:ring-2"
    >
      <X className="size-5" aria-hidden="true" />
    </button>
  )
  return (
    <aside
      aria-label={name}
      className="bg-background border-border hidden h-full w-96 shrink-0 flex-col border-s lg:flex"
    >
      {avatarPreset !== null ? (
        <AssistantHero
          name={name}
          avatarPreset={avatarPreset}
          status={status}
          approvalWaiting={approvalsCount > 0}
          draftText={draftText}
          action={close}
        />
      ) : (
        <div className="flex justify-end p-3">{close}</div>
      )}
      <div className="border-border flex gap-5.5 border-b px-6">
        {TABS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={tab === each}
            onClick={() => setTab(each)}
            className={cn(
              'focus-visible:ring-ring -mb-px inline-flex min-h-11.5 items-center gap-1.5 border-b-2 border-transparent text-[15px] transition-colors outline-none focus-visible:ring-2',
              tab === each
                ? 'border-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t(`conversations.panel.tabs.${each}`, { name: isolate(name) })}
            {each === 'approvals' && approvalsCount > 0 ? (
              <span className="bg-brand text-primary-foreground min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums">
                {formatNumber(approvalsCount, locale)}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="flex flex-1 flex-col overflow-y-auto pb-5">
        {tab === 'about' ? <About documents={documents} memory={memory} onMeet={onMeet} /> : null}
        {tab === 'approvals' ? <Approvals count={approvalsCount} /> : null}
        {tab === 'dates' ? <Dates reminders={reminders} /> : null}
      </div>
    </aside>
  )
}
