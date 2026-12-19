import { Link } from '@adonisjs/inertia/react'
import { Form } from '@adonisjs/inertia/react'
import { Paperclip, ShieldCheck, ListChecks, Brain } from 'lucide-react'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { useTranslation } from '~/hooks/use_translation'
import { formatNumber } from '~/lib/format'
import type { Data } from '@generated/data'

type ChatCard = NonNullable<Data.Chats.ChatMessage['card']>

/**
 * Shared card stub (K042): renders the LIVE-resolved record the
 * server attached to the message — approval status/target with a
 * link to the approvals settings surface (K040), task status/title —
 * or the neutral placeholder row for unknown/unresolved card types.
 * The stored stub itself is never rendered beyond type+id.
 */
export default function MessageCard({ card }: { card: ChatCard }) {
  const { t, locale } = useTranslation()
  const statusLabel = (status: string | null): string | null => {
    if (!status) {
      return null
    }
    const key = `conversations.chats.status.${status}`
    const label = t(key)
    return label === key ? status : label
  }

  if (card.type === 'approval' && card.status) {
    const target = card.targetAccount ?? card.recipient
    const status = statusLabel(card.status)
    return (
      <div
        data-slot="chat-card"
        data-card-type="approval"
        className="mt-3 flex flex-col gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
          <span className="font-medium">{t('conversations.chats.card.approval')}</span>
          {card.actionType ? <span dir="auto">{card.actionType}</span> : null}
          {status ? <Badge variant="neutral">{status}</Badge> : null}
        </div>
        {target ? (
          <p dir="auto" className="break-words">
            {target}
          </p>
        ) : null}
        {card.amountMinor !== null ? (
          <p>
            {card.currency ? `${card.currency} ` : ''}
            {formatNumber(card.amountMinor / 100, locale, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </p>
        ) : null}
        <Link
          route="settings.approvals.show"
          className="text-brand underline-offset-4 hover:underline"
        >
          {t('conversations.chats.card.viewApprovals')}
        </Link>
      </div>
    )
  }

  if (card.type === 'task' && (card.status || card.title)) {
    const status = statusLabel(card.status)
    return (
      <div
        data-slot="chat-card"
        data-card-type="task"
        className="mt-3 flex flex-col gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <ListChecks aria-hidden="true" className="size-4 shrink-0" />
          <span className="font-medium">{t('conversations.chats.card.task')}</span>
          {status ? <Badge variant="neutral">{status}</Badge> : null}
        </div>
        {card.title ? (
          <p dir="auto" className="break-words">
            {card.title}
          </p>
        ) : null}
      </div>
    )
  }

  if (
    card.type === 'memory_confirm' &&
    card.id &&
    (card.status === 'pending' || card.status === 'confirmed')
  ) {
    return (
      <div
        data-slot="chat-card"
        data-card-type="memory_confirm"
        className="mt-3 flex flex-col gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Brain aria-hidden="true" className="size-4 shrink-0" />
          <span className="font-medium">{t('conversations.chats.card.memoryConfirm')}</span>
          {card.status === 'confirmed' ? (
            <Badge variant="neutral">{t('conversations.chats.card.memoryConfirmed')}</Badge>
          ) : null}
        </div>
        {card.title ? (
          <p dir="auto" className="break-words">
            {card.title}
          </p>
        ) : null}
        {card.status === 'pending' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Form
              route="memory.confirmPending"
              routeParams={{ id: card.id }}
              method="patch"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" size="sm" disabled={processing}>
                  {t('conversations.chats.card.memoryConfirmSave')}
                </Button>
              )}
            </Form>
            <Form
              route="memory.dismissPending"
              routeParams={{ id: card.id }}
              method="delete"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" size="sm" variant="ghost" disabled={processing}>
                  {t('conversations.chats.card.memoryConfirmDismiss')}
                </Button>
              )}
            </Form>
          </div>
        ) : null}
      </div>
    )
  }

  if (
    card.type === 'forget_confirm' &&
    card.id &&
    (card.status === 'pending' || card.status === 'applied' || card.status === 'purged')
  ) {
    // K046: live-resolved from the deletion_requests proof row — the
    // localized summary rides `title`, buttons only while pending.
    return (
      <div
        data-slot="chat-card"
        data-card-type="forget_confirm"
        className="mt-3 flex flex-col gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
          <span className="font-medium">{t('conversations.chats.card.forgetConfirm')}</span>
          {card.status === 'applied' || card.status === 'purged' ? (
            <Badge variant="neutral">{t('conversations.chats.card.forgetApplied')}</Badge>
          ) : null}
        </div>
        {card.title ? (
          <p dir="auto" className="break-words">
            {card.title}
          </p>
        ) : null}
        {card.items && card.items.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm">
            {card.items.map((item, index) => (
              <li key={`${item.kind}:${index}`} dir="auto" className="break-words">
                {item.label}
              </li>
            ))}
          </ul>
        ) : null}
        {card.overflowCount && card.overflowCount > 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('conversations.chats.card.forgetMore', { count: card.overflowCount })}
          </p>
        ) : null}
        {card.id ? (
          <Link
            route="privacy.forgetPreview"
            routeParams={{ id: card.id }}
            className="text-brand underline-offset-4 hover:underline"
          >
            {t('conversations.chats.card.forgetViewAll')}
          </Link>
        ) : null}
        {card.status === 'pending' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Form
              route="privacy.forgetConfirm"
              routeParams={{ id: card.id }}
              method="post"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" size="sm" variant="destructive" disabled={processing}>
                  {t('conversations.chats.card.forgetConfirmAction')}
                </Button>
              )}
            </Form>
            <Form
              route="privacy.forgetCancel"
              routeParams={{ id: card.id }}
              method="post"
              options={{ preserveScroll: true }}
            >
              {({ processing }) => (
                <Button type="submit" size="sm" variant="ghost" disabled={processing}>
                  {t('conversations.chats.card.forgetConfirmCancel')}
                </Button>
              )}
            </Form>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-slot="chat-card"
      data-card-type={card.type}
      className="mt-3 flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-muted-foreground"
    >
      <Paperclip aria-hidden="true" className="size-4 shrink-0" />
      <span>{t('conversations.chats.card.placeholder')}</span>
    </div>
  )
}
