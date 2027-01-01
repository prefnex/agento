import type { ReactNode } from 'react'
import { File, Folder, Mail, Monitor, NotebookText, TriangleAlert } from 'lucide-react'
import {
  approvalKind,
  type ApprovalCardData,
  type ApprovalShape,
} from '~/components/chats/approval/approval_kinds'
import {
  DATE_KEYS,
  DAY,
  DAY_AND_TIME,
  LONG_KEYS,
  TIME,
  dateText,
  fieldsOf,
  inOrder,
  isDayOnly,
} from '~/components/chats/approval/approval_details'
import EventTimes from '~/components/chats/approval/event_times'
import { Badge } from '~/components/ui/badge'
import { useTranslation } from '~/hooks/use_translation'
import { formatBytes, formatDate, formatNumber } from '~/lib/format'
import { fileNameInOrder } from '~/lib/i18n'

/** What each shape draws by itself. Every other field still shows, under it (APR-13). */
const DRAWN: Record<ApprovalShape, readonly string[]> = {
  email: ['to', 'subject', 'body'],
  event: ['summary', 'start', 'end', 'allDay', 'attendees', 'location', 'description'],
  item: ['content'],
  share: ['emailAddress', 'role'],
  post: ['body', 'link', 'publishAt', 'pageRef'],
  comment: ['message', 'pageRef'],
  device: ['device', 'folder', 'goal', 'step'],
  message: [],
  pay: ['amount', 'amountMinor', 'currency', 'recipient'],
  other: [],
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="border-border flex items-center gap-2.5 border-b px-4 py-2.5 last:border-b-0">
      {children}
    </div>
  )
}

function LabelledRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Row>
      <span className="text-muted-foreground shrink-0 text-xs">{label}</span>
      <span className="min-w-0 flex-1 text-end break-words">{children}</span>
    </Row>
  )
}

function LongText({ children }: { children: string }) {
  return (
    <p dir="auto" className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
      {children}
    </p>
  )
}

function Person({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span
        aria-hidden="true"
        className="bg-brand-soft text-brand grid size-7 shrink-0 place-items-center rounded-pill text-xs font-semibold uppercase"
      >
        {name.trim().charAt(0)}
      </span>
      <bdi className="min-w-0 break-words">{name}</bdi>
    </span>
  )
}

const ITEM_ICONS = { file: File, email: Mail, page: NotebookText } as const

/** The thing itself, in its own shape, with nothing of it left out. */
export default function ApprovalPreview({ card }: { card: ApprovalCardData }) {
  const { t, locale } = useTranslation()
  const { shape, tone } = approvalKind(card.actionType)
  const fields = fieldsOf(card)
  const preview = card.approval?.preview
  const subject = preview?.subject
  const text = (key: string) => t(`conversations.chats.approval.${key}`)
  const fieldName = (key: string) => {
    const label = t(`conversations.chats.card.fields.${key}`)
    return label === `conversations.chats.card.fields.${key}` ? key : label
  }

  /** What is removed or shared, by the name its owner knows. */
  const item = () => {
    if (!subject?.title) {
      return (
        <Row>
          <TriangleAlert aria-hidden="true" className="text-warning size-5 shrink-0" />
          <span className="min-w-0 flex-1">{text('noName')}</span>
        </Row>
      )
    }
    const Icon = ITEM_ICONS[subject.kind as keyof typeof ITEM_ICONS] ?? File
    return (
      <Row>
        <Icon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
        <span className="min-w-0 flex-1 break-words">
          <bdi className="font-medium">{fileNameInOrder(subject.title)}</bdi>
          {subject.from ? (
            <bdi className="text-muted-foreground block text-xs">{subject.from}</bdi>
          ) : null}
        </span>
        {subject.size ? (
          <bdi className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {formatBytes(subject.size, locale)}
          </bdi>
        ) : null}
      </Row>
    )
  }

  const event = () => {
    const title = fields.summary ?? subject?.title
    const start = fields.start ?? subject?.start
    const end = fields.end ?? subject?.end
    if (!title && !start) {
      return item()
    }
    const isMoved = Boolean(fields.start && subject?.start)
    const people = [fields.location, fields.attendees].filter(Boolean)
    return (
      <>
        <div className="flex items-center gap-4 px-4 py-3.5">
          {start && !Number.isNaN(Date.parse(start)) ? (
            <span
              aria-hidden="true"
              className="bg-card shadow-elevation-1 w-16 shrink-0 overflow-hidden rounded-lg text-center"
            >
              <span className="bg-brand text-primary-foreground block py-0.5 text-xs font-medium">
                {dateText(start, locale, { month: 'short' })}
              </span>
              <span className="block py-1 text-2xl font-semibold tabular-nums">
                {dateText(start, locale, { day: 'numeric' })}
              </span>
            </span>
          ) : null}
          <div className="min-w-0">
            {title ? (
              <p dir="auto" className="font-semibold break-words">
                {title}
              </p>
            ) : null}
            {start ? (
              <p>
                {isDayOnly(start)
                  ? dateText(start, locale, DAY)
                  : dateText(start, locale, DAY_AND_TIME)}
                {end && !isDayOnly(end) ? ` – ${dateText(end, locale, TIME)}` : null}
              </p>
            ) : null}
            {isMoved && subject?.start !== fields.start ? (
              <p className="text-muted-foreground text-xs">
                {t('conversations.chats.approval.was', {
                  when: dateText(
                    subject!.start!,
                    locale,
                    isDayOnly(subject!.start!) ? DAY : DAY_AND_TIME
                  ),
                })}
              </p>
            ) : null}
            {people.map((value) => (
              <p key={value} dir="auto" className="text-muted-foreground text-xs break-words">
                {value}
              </p>
            ))}
          </div>
        </div>
        {fields.description ? (
          <div className="border-border border-t px-4 py-3">
            <LongText>{fields.description}</LongText>
          </div>
        ) : null}
        {start && end && preview?.overlaps?.length ? (
          <EventTimes event={{ title: title ?? null, start, end }} overlaps={preview.overlaps} />
        ) : null}
      </>
    )
  }

  const post = () => {
    const page = preview?.place ?? fields.pageRef ?? preview?.account
    const body = fields.body ?? subject?.title
    return (
      <div className="bg-card shadow-elevation-1 m-3 flex flex-col gap-2 rounded-lg px-4 py-3">
        {page ? (
          <div className="font-semibold">
            <Person name={page} />
          </div>
        ) : null}
        {fields.publishAt ? (
          <p className="text-muted-foreground text-xs">
            {dateText(fields.publishAt, locale, DAY_AND_TIME)}
          </p>
        ) : null}
        {body ? <LongText>{body}</LongText> : <p>{text('noPost')}</p>}
        {fields.link ? (
          <bdi dir="ltr" className="text-brand text-xs break-all">
            {fields.link}
          </bdi>
        ) : null}
      </div>
    )
  }

  const shapes: Record<ApprovalShape, () => ReactNode> = {
    email: () => (
      <>
        {fields.to ? (
          <Row>
            <span className="text-muted-foreground shrink-0 text-xs">{fieldName('to')}</span>
            <Person name={fields.to} />
          </Row>
        ) : null}
        <div className="flex flex-col gap-1.5 px-4 py-3.5">
          {fields.subject ? (
            <p dir="auto" className="font-semibold break-words">
              {fields.subject}
            </p>
          ) : null}
          {fields.body ? <LongText>{fields.body}</LongText> : null}
        </div>
      </>
    ),
    event,
    item: () => (
      <>
        {item()}
        {fields.content ? (
          <div className="px-4 py-3">
            <LongText>{fields.content}</LongText>
          </div>
        ) : null}
      </>
    ),
    share: () => (
      <>
        {item()}
        {fields.emailAddress ? (
          <Row>
            <span className="min-w-0 flex-1">
              <Person name={fields.emailAddress} />
            </span>
            {fields.role ? (
              <Badge variant={fields.role === 'writer' ? 'warning' : 'neutral'}>
                {text(`roles.${fields.role}`)}
              </Badge>
            ) : null}
          </Row>
        ) : null}
      </>
    ),
    post,
    comment: () => (
      <div className="flex flex-col gap-2 px-4 py-3.5">
        {preview?.place ? <Person name={preview.place} /> : null}
        {fields.message ? <LongText>{fields.message}</LongText> : null}
      </div>
    ),
    device: () => (
      <>
        {(fields.device ?? card.targetAccount) ? (
          <Row>
            <Monitor aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
            <bdi className="min-w-0 flex-1 break-words">{fields.device ?? card.targetAccount}</bdi>
          </Row>
        ) : null}
        {fields.folder ? (
          <Row>
            <Folder aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
            <span className="flex-1">{fieldName('folder')}</span>
            <bdi dir="ltr" className="min-w-0 break-all">
              {fields.folder}
            </bdi>
          </Row>
        ) : null}
        {(fields.step ?? fields.goal) ? (
          <div className="px-4 py-3">
            <LongText>{(fields.step ?? fields.goal)!}</LongText>
          </div>
        ) : null}
      </>
    ),
    message: () => (
      <>
        {card.recipient ? (
          <Row>
            <span className="text-muted-foreground shrink-0 text-xs">{fieldName('to')}</span>
            <Person name={card.recipient} />
          </Row>
        ) : null}
        {card.title ? (
          <div className="px-4 py-3">
            <LongText>{card.title}</LongText>
          </div>
        ) : null}
        {card.nextFireAt ? (
          <LabelledRow label={text('when')}>
            {formatDate(card.nextFireAt, locale, DAY_AND_TIME)}
            {card.recurrenceLabel ? ` · ${card.recurrenceLabel}` : null}
          </LabelledRow>
        ) : null}
      </>
    ),
    pay: () =>
      card.recipient ? (
        <LabelledRow label={fieldName('to')}>
          <bdi>{card.recipient}</bdi>
        </LabelledRow>
      ) : null,
    other: () =>
      [card.targetAccount, card.recipient]
        .filter((value) => value && !(card.details ?? []).some((detail) => detail.value === value))
        .map((value) => (
          <Row key={value}>
            <bdi className="min-w-0 flex-1 break-words">{value}</bdi>
          </Row>
        )),
  }

  const rest = inOrder(card.details ?? []).filter(
    ({ key }) => !DRAWN[shape].includes(key) && !(key === 'accountRef' && preview?.account)
  )

  return (
    <div className="bg-muted/60 mx-4 overflow-hidden rounded-xl text-sm leading-relaxed">
      {card.amountMinor !== null ? (
        <p className="px-4 py-5 text-center text-3xl font-semibold tabular-nums">
          {formatNumber(card.amountMinor / 100, locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}{' '}
          <bdi className="text-base font-medium">{card.currency}</bdi>
        </p>
      ) : null}
      {shape === 'post' && tone === 'destructive' && !subject?.title ? item() : shapes[shape]()}
      {rest.map(({ key, value }) =>
        LONG_KEYS.has(key) ? (
          <div key={key} className="border-border border-t px-4 py-3">
            <p className="text-muted-foreground text-xs">{fieldName(key)}</p>
            <LongText>{value}</LongText>
          </div>
        ) : (
          <LabelledRow key={key} label={fieldName(key)}>
            <bdi>{DATE_KEYS.has(key) ? dateText(value, locale, DAY_AND_TIME) : value}</bdi>
          </LabelledRow>
        )
      )}
    </div>
  )
}
