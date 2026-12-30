import { useState } from 'react'
import { Form } from '@adonisjs/inertia/react'
import { ShieldCheck } from 'lucide-react'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Field, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { useTranslation } from '~/hooks/use_translation'
import { formatDate, formatNumber } from '~/lib/format'
import type { Data } from '@generated/data'

type ChatCard = NonNullable<Data.Chats.ChatMessage['card']>

const DATE_KEYS = new Set(['start', 'end', 'publishAt'])
const LONG_KEYS = new Set(['body', 'message', 'content', 'description'])

const TIME = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } as const

/**
 * One approval in the chat, decided where it is read (APR-13, APR-14):
 * everything that will be done, then Approve, Edit and Reject while it
 * still waits. Editing asks again for the new version.
 */
export default function ApprovalCard({ card }: { card: ChatCard }) {
  const { t, locale } = useTranslation()
  const [editing, setEditing] = useState(false)

  /** A name we have no text for yet is shown as it is. */
  const named = (key: string, fallback: string) => {
    const label = t(key)
    return label === key ? fallback : label
  }
  const details = card.details ?? []
  const editable = details.filter((detail) => detail.editable)
  const shown = new Set(details.map(({ value }) => value))
  const targets = [card.targetAccount, card.recipient].filter(
    (target): target is string => Boolean(target) && !shown.has(target!)
  )
  const valueOf = ({ key, value }: (typeof details)[number]) =>
    DATE_KEYS.has(key) && !Number.isNaN(Date.parse(value)) && value.includes('T')
      ? formatDate(value, locale, TIME)
      : value
  // An action whose shared text needs values has its own here: the details below hold them.
  const actionName = (type: string) => {
    const own = `conversations.chats.card.actions.${type}`
    return t(own) === own ? named(`common.assistant.approvals.actions.${type}`, type) : t(own)
  }
  const fieldName = (key: string) => named(`conversations.chats.card.fields.${key}`, key)

  return (
    <div
      data-slot="chat-card"
      data-card-type="approval"
      className="mt-3 flex flex-col gap-1.5 rounded-lg border border-border bg-background/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
        <span className="font-medium">{t('conversations.chats.card.approval')}</span>
        {card.actionType ? <span dir="auto">{actionName(card.actionType)}</span> : null}
        {card.status ? (
          <Badge variant="neutral">
            {named(`conversations.chats.status.${card.status}`, card.status)}
          </Badge>
        ) : null}
      </div>
      {targets.map((target) => (
        <p key={target} dir="auto" className="break-words">
          {target}
        </p>
      ))}
      {card.amountMinor !== null ? (
        <p>
          {card.currency ? `${card.currency} ` : ''}
          {formatNumber(card.amountMinor / 100, locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}
        </p>
      ) : null}
      {card.actionType === 'scheduled_message' && card.title ? (
        <p dir="auto" className="break-words">
          {card.title}
        </p>
      ) : null}
      {card.actionType === 'scheduled_message' && card.nextFireAt ? (
        <p className="text-sm tabular-nums">
          {formatDate(card.nextFireAt, locale, TIME)}
          {card.recurrenceLabel ? <span> · {card.recurrenceLabel}</span> : null}
        </p>
      ) : null}
      {!editing && details.length > 0 ? (
        <dl className="flex flex-col gap-1.5">
          {details.map((detail) => (
            <div key={detail.key}>
              <dt className="text-xs text-muted-foreground">{fieldName(detail.key)}</dt>
              <dd className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
                {LONG_KEYS.has(detail.key) ? (
                  <p dir="auto">{valueOf(detail)}</p>
                ) : (
                  <bdi>{valueOf(detail)}</bdi>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {card.status === 'pending' && card.id && editing ? (
        <Form
          route="approvals.decide"
          routeParams={{ id: card.id }}
          method="post"
          options={{ preserveScroll: true }}
          transform={(values) => ({ decision: 'edit', edits: values })}
          onSuccess={() => setEditing(false)}
          className="flex flex-col gap-3"
        >
          {({ processing }) => (
            <>
              {editable.map(({ key, value }) => {
                const id = `${card.id}-${key}`
                return (
                  <Field key={key}>
                    <FieldLabel htmlFor={id}>{fieldName(key)}</FieldLabel>
                    {LONG_KEYS.has(key) ? (
                      <Textarea id={id} name={key} defaultValue={value} dir="auto" required />
                    ) : (
                      <Input id={id} name={key} defaultValue={value} dir="auto" required />
                    )}
                  </Field>
                )
              })}
              <p className="text-sm text-muted-foreground">
                {t('conversations.chats.card.approvalEditHint')}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={processing}>
                  {t('conversations.chats.card.approvalEditSave')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  {t('conversations.chats.card.approvalEditCancel')}
                </Button>
              </div>
            </>
          )}
        </Form>
      ) : null}

      {card.status === 'pending' && card.id && !editing ? (
        <Form
          route="approvals.decide"
          routeParams={{ id: card.id }}
          method="post"
          options={{ preserveScroll: true }}
        >
          {({ processing }) => (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" name="decision" value="approve" disabled={processing}>
                {t('conversations.chats.card.approvalApprove')}
              </Button>
              {editable.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={processing}
                  onClick={() => setEditing(true)}
                >
                  {t('conversations.chats.card.approvalEdit')}
                </Button>
              ) : null}
              <Button
                type="submit"
                size="sm"
                variant="ghost"
                name="decision"
                value="reject"
                disabled={processing}
              >
                {t('conversations.chats.card.approvalReject')}
              </Button>
            </div>
          )}
        </Form>
      ) : null}
    </div>
  )
}
